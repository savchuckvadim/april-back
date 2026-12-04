import {
    Body,
    Controller,
    Get,
    HttpCode,
    Logger,
    NotFoundException,
    Param,
    Post,
    Query,
} from '@nestjs/common';
import {
    ApiBody,
    ApiConflictResponse,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiQuery,
    ApiTags,
} from '@nestjs/swagger';
import { randomUUID } from 'crypto';
import { annotateCallContext } from '@lib/core/call-context';
import { QueueDispatcherService } from '@/modules/queue/dispatch/queue-dispatcher.service';
import { QueueNames } from '@/modules/queue/constants/queue-names.enum';
import { JobNames } from '@/modules/queue/constants/job-names.enum';
import { EventSalesFlowDto } from '../dto/event-sale-flow/event-sales-flow.dto';
import {
    EnumEventFlowStatus,
    EventFlowOperationDto,
} from '../dto/response/event-flow-operation.dto';
import { TakeoverPreviewDto } from '../dto/response/takeover-preview.dto';
import { EventReportTakeoverPreviewService } from '../services/takeover/takeover-preview.service';
import { EventFlowJobData } from '../dto/event-flow-job.dto';
import { EventFlowStatusService } from '../services/status/event-flow-status.service';
import { StagePredictService } from '../services/stage-predict/stage-predict.service';
import {
    StagePredictRequestDto,
    StagePredictResponseDto,
} from '../dto/stage-predict/stage-predict.dto';
import { EventFlowGuardService } from '../services/flow-guard/event-flow-guard.service';
import {
    EVENT_FLOW_SETTLE,
    EventFlowDuplicateGuardService,
} from '../services/flow-guard/event-flow-duplicate-guard.service';
import { eventReportCallContext } from '../lib/event-report-call-context';

@ApiTags('Event Sales')
@Controller('event-sales')
export class EventSalesController {
    private readonly logger = new Logger(EventSalesController.name);

    constructor(
        private readonly queue: QueueDispatcherService,
        private readonly status: EventFlowStatusService,
        private readonly stagePredict: StagePredictService,
        private readonly flowGuard: EventFlowGuardService,
        private readonly duplicates: EventFlowDuplicateGuardService,
        // Перехват клиента: предпросмотр для вопроса «Забрать себе?».
        private readonly takeoverPreview: EventReportTakeoverPreviewService,
    ) {}

    /**
     * Предикт смены стадии основной воронки — ДО отправки отчёта.
     * Фронт зовёт его при смене статуса/типа плана, чтобы показать
     * стадийные чек-листы («Клиент на решении», «Продажа») заранее.
     */
    @ApiOperation({
        summary: 'Предикт стадии основной сделки',
        description:
            'Считает, куда отправка отчёта с таким контекстом двинет ' +
            'основную сделку (та же лестница, что у реального flow). ' +
            'UX-хинт для чек-листов: реальный прогон пересчитает стадию сам.',
    })
    @ApiBody({ type: StagePredictRequestDto })
    @ApiOkResponse({ type: StagePredictResponseDto })
    @Post('stage-predict')
    @HttpCode(200)
    async getStagePredict(
        @Body() dto: StagePredictRequestDto,
    ): Promise<StagePredictResponseDto> {
        return this.stagePredict.predict(dto);
    }

    /**
     * Приём отчёта менеджера из приложения «Звонки».
     *
     * Контроллер только принимает и ставит в очередь: сам flow (batch Битрикса
     * на десятки команд) выполняет {@link EventFlowProcessor}. Раньше всё это
     * крутилось внутри HTTP-запроса, и менеджер ждал ответа минутами.
     *
     * Отчёт — команда, а не запрос, поэтому у операции есть id: повторный POST
     * с тем же `operationId` не выполнит её второй раз, а вернёт текущий статус.
     * Это же спасает при обрыве связи — клиент повторяет запрос, а не рискует
     * записать отчёт дважды. Исключение — упавшая операция: её повтор (кнопка
     * «Повторить») ставит отчёт заново тем же id, заново занимая дело.
     */
    @ApiOperation({
        summary: 'Event sales flow: принять отчёт в обработку',
        description:
            'Ставит отправку отчёта в очередь и отвечает сразу. Исход приходит ' +
            'по WS-событию `event-sales-flow:done` / `event-sales-flow:error` на ' +
            'переданный `socketId`, а также доступен поллингом ' +
            '`GET /event-sales/flow/status/{operationId}`. Повторный вызов с тем ' +
            'же `operationId` возвращает статус уже принятой операции и НЕ ' +
            'выполняет flow второй раз — кроме упавшей (`failed`): её отчёт ' +
            'ставится в очередь заново под тем же `operationId`.',
    })
    @ApiBody({ type: EventSalesFlowDto })
    @ApiOkResponse({
        description:
            'Операция принята (или уже была принята ранее; упавшая — ' +
            'поставлена в очередь заново, статус снова `queued`).',
        type: EventFlowOperationDto,
    })
    @ApiConflictResponse({
        description:
            'По этому делу (или с этим итогом по сделке) отчёт уже ' +
            'отправляется или принят несколько минут назад — второй не ' +
            'записывается. В тексте ошибки — что сказать менеджеру.',
    })
    @Post('flow')
    @HttpCode(200)
    async getFlow(
        @Body() dto: EventSalesFlowDto,
    ): Promise<EventFlowOperationDto> {
        // Подпись тревог Битрикса для работы самой ручки; сам отчёт пишет
        // воркер очереди и подписывает его так же (EventFlowProcessor).
        annotateCallContext(() => eventReportCallContext(dto));
        // Согласованность DTO проверяется ДО очереди: 400 отсюда фронт
        // покажет баннером, 400 из воркера не увидит никто.
        await this.flowGuard.assertValid(dto);

        const operationId = dto.operationId || randomUUID();

        const existing = await this.status.get(dto.domain, operationId);
        if (existing && existing.status !== EnumEventFlowStatus.FAILED) {
            this.logger.log(
                `event-sales/flow: operation ${operationId} уже принята ` +
                    `(${existing.status}) — повторно не выполняем`,
            );
            return existing;
        }
        // Упавшая операция: «Повторить» во фронте шлёт тот же operationId, и
        // без новой постановки менеджер снова получал бы старую ошибку.
        if (existing) {
            this.logger.warn(
                `event-sales/flow: operation ${operationId} упала ` +
                    `${existing.finishedAt ?? '—'} (${existing.error ?? 'без текста'}) ` +
                    '— повторная постановка тем же id',
            );
        }

        // Второй отчёт по тому же делу, пока первый в очереди или только
        // что выполнен, — новая операция, и проверка выше его не ловит:
        // отвечаем 409 с понятным текстом вместо дублей в KPI и истории.
        await this.duplicates.claim(dto, operationId);

        this.logger.log(
            `event-sales/flow: domain=${dto.domain}, operationId=${operationId}, ` +
                `plan=${dto.plan?.type?.current?.code}, report=${dto.report?.resultStatus}`,
        );

        try {
            const operation = await this.status.setQueued(
                dto.domain,
                operationId,
                new Date().toISOString(),
            );

            const jobData: EventFlowJobData = {
                operationId,
                domain: dto.domain,
                socketId: dto.socketId,
                dto,
            };
            // jobId от операции: два одинаковых запроса не породят два прогона.
            await this.queue.dispatch(
                QueueNames.EVENT_SALES_FLOW,
                JobNames.EVENT_SALES_FLOW,
                jobData,
                this.flowJobId(operationId, existing),
                { removeOnComplete: true, removeOnFail: true },
            );

            return operation;
        } catch (error) {
            // Отчёт не встал в очередь — дело свободно для повторной отправки.
            await this.duplicates.settle(
                dto,
                operationId,
                EVENT_FLOW_SETTLE.failed,
            );
            throw error;
        }
    }

    /**
     * Id джоба. Повтор упавшей операции — свой id: прежний джоб Bull
     * удаляет не мгновенно, и `add` с тем же id молча не добавил бы ничего
     * (операция зависла бы в `queued`). Id выводится из времени падения,
     * поэтому два одновременных «Повторить» по одному провалу — один прогон.
     */
    private flowJobId(
        operationId: string,
        failed: EventFlowOperationDto | null,
    ): string {
        if (!failed) return operationId;
        const failedAt = Date.parse(failed.finishedAt ?? '');
        return `${operationId}:retry:${Number.isFinite(failedAt) ? failedAt : Date.now()}`;
    }

    /**
     * Статус операции. Фолбэк к WS: сокета может не быть (другая реплика,
     * оборванное соединение, перезагруженный фрейм), а исход знать надо.
     */
    @ApiOperation({
        summary: 'Статус операции отправки отчёта',
        description:
            'Возвращает состояние операции: `queued`, `running`, `done` или ' +
            '`failed`. Статус живёт час после завершения.',
    })
    @ApiParam({ name: 'operationId', description: 'Идентификатор операции.' })
    @ApiQuery({
        name: 'domain',
        description:
            'Домен портала — в его пространстве живёт статус операции.',
    })
    @ApiOkResponse({ type: EventFlowOperationDto })
    @Get('flow/status/:operationId')
    async getFlowStatus(
        @Param('operationId') operationId: string,
        @Query('domain') domain: string,
    ): Promise<EventFlowOperationDto> {
        const operation = await this.status.get(domain, operationId);
        if (!operation) {
            throw new NotFoundException(
                `Операция ${operationId} не найдена: статус живёт час после ` +
                    `завершения, либо домен указан неверно.`,
            );
        }
        return operation;
    }

    /**
     * Перехват клиента: что заберёт и закроет отправка этого отчёта. Фронт
     * зовёт ПЕРЕД отправкой, когда на портале включены перехват всей работы
     * и подтверждение, — и спрашивает менеджера «Забрать себе?».
     */
    @ApiOperation({
        summary: 'Перехват клиента: предпросмотр перед отправкой отчёта',
        description:
            'Тот же расчёт, что при отправке с ответом «Забрать себе», но ' +
            'без единой записи в Битрикс: какая сделка коллеги перейдёт к ' +
            'менеджеру, какие сделки, задачи, презентации и ЗПР закроются, ' +
            'какие сделки защищены поздней стадией. `ask: false` — ' +
            'спрашивать не нужно (перехват или подтверждение выключены, ' +
            'чужой работы нет).',
    })
    @ApiBody({ type: EventSalesFlowDto })
    @ApiOkResponse({ type: TakeoverPreviewDto })
    @Post('flow/takeover-preview')
    @HttpCode(200)
    async getTakeoverPreview(
        @Body() dto: EventSalesFlowDto,
    ): Promise<TakeoverPreviewDto> {
        return this.takeoverPreview.preview(dto);
    }
}
