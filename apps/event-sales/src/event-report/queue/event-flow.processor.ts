import { Process, Processor } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bull';
import { QueueNames } from '@/modules/queue/constants/queue-names.enum';
import { JobNames } from '@/modules/queue/constants/job-names.enum';
import { QueueConcurrencyService } from '@/modules/queue/concurrency/queue-concurrency.service';
import { WsService } from '@/core/ws';
import {
    annotateCallContext,
    CallSource,
    runAsInteractive,
    runAsManagerAction,
} from '@lib/core/call-context';
import {
    EVENT_FLOW_SETTLE,
    EnumEventFlowStatus,
    EventFlowOperationDto,
    EventFlowStatusService,
    EventReportJournalStore,
} from '@lib/event-report-flow';
import {
    EVENT_FLOW_BITRIX_TIMEOUT_MS,
    EVENT_FLOW_WS_EVENTS,
    FLOW_CONCURRENCY,
    MAX_PER_DOMAIN,
    MAX_SLOT_RETRIES,
    SLOT_RETRY_DELAY_MS,
} from '../constants/event-flow.const';
import { eventReportCallContext } from '../lib/event-report-call-context';
import {
    EventFlowFailureText,
    describeEventFlowFailure,
} from '../lib/event-report-bitrix.error';
import { eventFlowEntityKey } from '../lib/event-flow-entity-key';
import { EventFlowJobData } from '../dto/event-flow-job.dto';
import { EventFlowDuplicateGuardService } from '../services/flow-guard/event-flow-duplicate-guard.service';
import { EventReportUseCase } from '../use-cases/event-report.use-case';
import { EventReportTmcUseCase } from '../../event-report-tmc/use-cases/event-report-tmc.use-case';
import { isTmcReport } from '../../event-report-tmc/lib/is-tmc-report';

/**
 * Воркер отправки отчёта менеджера.
 *
 * Здесь и только здесь выполняется batch Битрикса: раньше он крутился прямо в
 * HTTP-запросе, и менеджер ждал его целиком. Теперь контроллер отвечает сразу,
 * а исход доезжает по WS (или поллингом статуса, если сокета нет).
 *
 * Параллелизм: отчёты идут по несколько сразу, но по ОДНОМУ КЛИЕНТУ — строго
 * последовательно (Redis-лок). Без лока два отчёта по одному клиенту оба
 * искали бы «текущую основную сделку» и оба могли её создать — дубль, плюс
 * перемешанные batch-записи полей.
 */
@Injectable()
@Processor(QueueNames.EVENT_SALES_FLOW)
export class EventFlowProcessor {
    private readonly logger = new Logger(EventFlowProcessor.name);

    constructor(
        private readonly ws: WsService,
        private readonly status: EventFlowStatusService,
        private readonly useCase: EventReportUseCase,
        // Режим «Менеджер ТМЦ»: отчёт ведёт поток ТМЦ (выбор — по
        // подразделению в DTO, как выбирал сервис легаси-хук).
        private readonly tmcUseCase: EventReportTmcUseCase,
        private readonly concurrency: QueueConcurrencyService,
        private readonly duplicates: EventFlowDuplicateGuardService,
        // Журнал отчёта на 3 дня: итог попытки, этап сбоя («Отчёты с ошибкой»).
        private readonly journal: EventReportJournalStore,
    ) {
        // Как у ColdHooksProcessor: без этой строки в логе нельзя отличить
        // «воркер не поднялся» от «джобов не было» — а разница критичная,
        // в первом случае отчёты молча копятся в очереди.
        this.logger.log(
            `EventFlowProcessor initialized (concurrency=${FLOW_CONCURRENCY}, maxPerDomain=${MAX_PER_DOMAIN})`,
        );
    }

    @Process({ name: JobNames.EVENT_SALES_FLOW, concurrency: FLOW_CONCURRENCY })
    @CallSource(`queue:${JobNames.EVENT_SALES_FLOW}`)
    async handle(job: Job<EventFlowJobData>): Promise<void> {
        const { operationId, domain, socketId, dto } = job.data;
        const waitedMs = Date.now() - job.timestamp;
        this.logger.log(
            `EVENT_SALES_FLOW jobId=${job.id} operationId=${operationId} ` +
                `domain=${domain} waitedMs=${waitedMs}`,
        );

        const operation = await this.status.get(domain, operationId);
        if (!operation) {
            // Статус протух или его затёрли — выполнять команду вслепую нельзя:
            // не сможем ни сообщить исход, ни защититься от повтора.
            this.logger.error(
                `operation ${operationId} не найдена в статусах — job отменён`,
            );
            return;
        }

        /*
         * Гейт по СТАТУСУ, а не только по существованию операции (находка
         * ревью): Bull доставляет джоб как минимум один раз — упади воркер
         * ПОСЛЕ выполнения batch'а, stalled-чекер отдаст джоб повторно, и
         * без гейта отчёт прогнался бы в Битрикс второй раз (дубли KPI,
         * истории, элементов смартов). Статус — единственная защита от
         * повторного выполнения, и применять её обязан именно воркер.
         */
        if (operation.status === EnumEventFlowStatus.DONE) {
            this.logger.warn(
                `operation ${operationId} уже выполнена — повторная доставка джоба, batch не выполняется`,
            );
            this.notify(socketId, EVENT_FLOW_WS_EVENTS.DONE, operation);
            return;
        }
        if (operation.status === EnumEventFlowStatus.FAILED) {
            this.logger.warn(
                `operation ${operationId} уже помечена ошибкой — повторная доставка джоба пропущена`,
            );
            return;
        }
        if (operation.status === EnumEventFlowStatus.RUNNING) {
            // Воркер умер посреди выполнения (или stall-гонка). Повторный
            // прогон частично отправленного batch'а — осознанный компромисс
            // at-least-once (так было и до параллелизма); главное — сказать
            // об этом в лог, чтобы дубли в инцидентах были объяснимы.
            this.logger.warn(
                `operation ${operationId} в статусе running — повторный прогон после падения воркера`,
            );
        }

        const slot = await this.concurrency.acquire({
            queue: QueueNames.EVENT_SALES_FLOW,
            domain,
            entityKey: eventFlowEntityKey(dto),
            maxPerDomain: MAX_PER_DOMAIN,
            // Выкладка оборвала отчёт — его лок клиента остался в Redis.
            // По id операции повторная доставка забирает свой лок сразу.
            ownerId: operationId,
        });
        if (!slot.acquired) {
            await this.requeue(job, slot.reason);
            return;
        }

        /*
         * setRunning — УЖЕ внутри try (находка ревью): упади он (Redis/кэш),
         * незакрытый слот навсегда занял бы клиента и место домена, а отчёт
         * молча исчез бы без setFailed.
         */
        let running = operation;
        try {
            const startedAt = new Date().toISOString();
            running = await this.status.setRunning(
                domain,
                operation,
                startedAt,
            );
            await this.journal.markRunning(domain, operationId, startedAt);
            // Отчёт менеджера — интерактив: человек смотрит на экран финиша
            // и ждёт исход. Очередь работает вне HTTP-запроса и по умолчанию
            // считалась бы фоном — тогда отчёты стояли бы в ограничителе
            // Битрикса за кронами (см. @lib/core/call-context).
            const useCase = isTmcReport(dto) ? this.tmcUseCase : this.useCase;
            // Действие менеджера: метод Битрикса занят — ждём, а не падаем.
            // Подпись тревог и журнала сбоев (отчёт, карточка, сотрудник) —
            // внутри контекста отчёта; таймаут обращения — свой (константа).
            const result = await runAsManagerAction(() =>
                runAsInteractive(
                    `queue:${QueueNames.EVENT_SALES_FLOW}`,
                    () => {
                        annotateCallContext(() => eventReportCallContext(dto));
                        return useCase.execute(dto, socketId);
                    },
                    { requestTimeoutMs: EVENT_FLOW_BITRIX_TIMEOUT_MS },
                ),
            );
            const finishedAt = new Date().toISOString();
            await this.journal.markDone(domain, operationId, finishedAt);
            const done = await this.status.setDone(
                domain,
                running,
                result,
                finishedAt,
            );
            this.notify(socketId, EVENT_FLOW_WS_EVENTS.DONE, done);
            await this.duplicates.settle(
                dto,
                operationId,
                EVENT_FLOW_SETTLE.done,
            );
        } catch (error) {
            // Экран менеджера — без технических подробностей (сбой Битрикса
            // на ядре отчёта), причина как есть — в журнал.
            const failure = describeEventFlowFailure(error);
            this.logger.error(
                `operation ${operationId} (${domain}) не выполнена: ${failure.journal}`,
            );
            await this.markFailed(job.data, running, failure);
            throw error;
        } finally {
            await slot.release();
        }
    }

    /**
     * Провал попытки: журнал → замок дела → статус → событие фронту.
     *
     * Журнал ДО статуса: «Повторить» возможен только после `failed`, и его
     * «в очереди» не затрётся нашим «упал» (сбой Redis журнала отчёт не
     * роняет). Замок тоже ДО `setFailed`: о провале фронт узнаёт из статуса,
     * и «Повторить» обязан занять свежий замок, а не тот, что воркер снимет
     * следом. Сбой Redis не мешает пометить операцию: вечный `running` хуже
     * несвоевременного замка.
     */
    private async markFailed(
        data: EventFlowJobData,
        operation: EventFlowOperationDto | null,
        failure: EventFlowFailureText,
    ): Promise<void> {
        const { domain, operationId } = data;
        const at = new Date().toISOString();
        await this.journal.markFailed(domain, operationId, {
            at,
            stage: failure.stage,
            screen: failure.screen,
            journal: failure.journal,
        });
        try {
            await this.duplicates.settle(
                data.dto,
                operationId,
                EVENT_FLOW_SETTLE.failed,
            );
        } catch (error) {
            this.logger.warn(
                `operation ${operationId}: замок дела не снят — ${String(error)}`,
            );
        }
        if (!operation) return;
        const failed = await this.status.setFailed(
            domain,
            operation,
            failure.screen,
            at,
        );
        this.notify(data.socketId, EVENT_FLOW_WS_EVENTS.ERROR, failed);
    }

    /**
     * Слот занят — джоб уезжает в конец очереди с задержкой. Именно
     * перекладка, а не ожидание в обработчике: воркер, стоящий на локе,
     * держал бы слот concurrency и не брал чужие отчёты.
     */
    private async requeue(
        job: Job<EventFlowJobData>,
        reason: string | undefined,
    ): Promise<void> {
        const retries = (job.data.slotRetries ?? 0) + 1;
        if (retries > MAX_SLOT_RETRIES) {
            // Отдельная ветка: молчаливое «сдаёмся» оставило бы отчёт
            // навсегда в статусе «в очереди» без единой строки в логе.
            this.logger.error(
                `operation ${job.data.operationId} (${job.data.domain}): слот не освободился за ${MAX_SLOT_RETRIES} попыток (${reason}) — отчёт помечен ошибкой`,
            );
            const operation = await this.status.get(
                job.data.domain,
                job.data.operationId,
            );
            // Журнал и замок — до статуса, как в провале отчёта.
            await this.markFailed(job.data, operation, {
                screen: 'Очередь портала перегружена: отчёт не удалось выполнить, повторите отправку',
                journal: `слот не освободился: ${reason ?? '—'}`,
                stage: null,
            });
            return;
        }

        this.logger.log(
            `operation ${job.data.operationId}: слот занят (${reason}), ` +
                `перекладка #${retries}`,
        );
        await job.queue.add(
            JobNames.EVENT_SALES_FLOW,
            { ...job.data, slotRetries: retries },
            {
                delay: SLOT_RETRY_DELAY_MS,
                removeOnComplete: true,
                removeOnFail: true,
            },
        );
    }

    private notify(
        socketId: string | undefined,
        event: string,
        data: unknown,
    ): void {
        if (!socketId) return;
        this.ws.sendToClient(socketId, { event, data });
    }
}
