import { Body, Controller, Logger, Post, Query } from '@nestjs/common';
import { ColdCallQueryDto, EnumColdCallIsTmc } from '../dto/cold.dto';
import { ColdCallHookResponseDto } from '../dto/cold-call-response.dto';
import { BxWebHookDto } from '@lib/bitrix/dto/bx-webhook.dto';
import { ColdHookSilinceEndpointV2Service } from '../services/silence/cold-hook-silince-endpoint.service';
import { toColdCallData } from '../lib/cold-call-data';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { annotateCallContext, BackgroundCalls } from '@lib/core/call-context';
import { coldCallCallContext } from '../lib/cold-call-call-context';

@ApiTags('Event Sales Cold Hook')
@BackgroundCalls()
@Controller('event-sales-hook')
export class EventSalesHookV2Controller {
    private readonly logger = new Logger(EventSalesHookV2Controller.name);

    constructor(
        private readonly hookEdpointService: ColdHookSilinceEndpointV2Service,
    ) {}

    /**
     * Постановка холодного звонка.
     *
     * Принимает хук из Bitrix (домен берётся из тела `auth.domain`), а параметры
     * самого звонка — из query (`ColdCallQueryDto`). Сырой `deadline` приходит
     * БЕЗ таймзоны и трактуется как локальное время портала; его дальнейшая
     * конвертация в server-time задач (Москва) и CRM-поля логируется по тегу
     * `[DEADLINE]` на всём пути обработки.
     */
    @Post('cold-call-v2')
    @ApiOperation({
        summary: 'Поставить холодный звонок',
        description:
            'Принимает хук холодного звонка и кладёт его в silence-буфер на ' +
            'отложенную обработку. Создание сделок, задачи и элементов KPI в ' +
            'Bitrix выполняется асинхронно после окна тишины. Дедлайн (query ' +
            '`deadline`) трактуется как локальное время портала и конвертируется ' +
            'в Москву для задачи и в локаль портала для CRM-полей.',
    })
    @ApiBody({
        type: BxWebHookDto,
        description:
            'Тело хука Bitrix. Используется только `auth.domain` — портал, ' +
            'для которого ставится холодный звонок (определяет таймзону).',
    })
    @ApiOkResponse({
        type: ColdCallHookResponseDto,
        description:
            'Хук принят и поставлен в очередь отложенной обработки ' +
            '(silence-буфер). Ответ описывает факт приёма, а не результат ' +
            'создания сущностей в Bitrix.',
    })
    async coldCall(
        @Body() body: BxWebHookDto,
        @Query() dto: ColdCallQueryDto,
    ): Promise<ColdCallHookResponseDto> {
        const domain = body.auth.domain;
        annotateCallContext(() => coldCallCallContext(domain, dto));
        if (dto.isTmc === EnumColdCallIsTmc.Y) {
            this.logger.warn(
                `${domain}: обзвон ТМЦ пришёл в cold-call-v2 и ставится как обычный — переведите процесс на cold-call-tmc`,
                { telegram: true, domain },
            );
        }
        this.logger.log(
            `[DEADLINE][controller] POST cold-call domain=${domain} ` +
                `entityType=${dto.entityType} entityId=${dto.entityId} ` +
                `responsible=${dto.responsible} created=${dto.created} ` +
                `isTmc=${dto.isTmc} force=${dto.force ?? 'N(default)'} ` +
                `busy=${dto.busy ?? '-'} skipBusy=${dto.skipBusy ?? 'N(default)'} ` +
                `rawDeadline="${dto.deadline}" ` +
                `(сырой ввод, локальное время портала, БЕЗ таймзоны)`,
        );
        return this.hookEdpointService.createColdCallHook(
            domain,
            toColdCallData(dto),
        );
    }
}
