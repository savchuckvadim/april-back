import {
    Body,
    Controller,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    ParseUUIDPipe,
    Post,
    Query,
    UseGuards,
    UseInterceptors,
} from '@nestjs/common';
import {
    ApiAcceptedResponse,
    ApiBearerAuth,
    ApiForbiddenResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
    ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { pageResult, resolvePage } from '@lib/shared';
import { OnecKeyGuard } from '../guards/onec-key.guard';
import { OnecTraceInterceptor } from '../interceptors/onec-trace.interceptor';
import { CurrentOnecPortal } from '../guards/onec-portal.decorator';
import { OnecPaymentService } from '../services/onec-payment.service';
import { ONEC_LIST_PAGE } from '../lib/onec-list-page';
import {
    OnecPaymentListQueryDto,
    OnecPaymentRequestDto,
} from '../dto/onec-payment-request.dto';
import {
    OnecPaymentListDto,
    OnecPaymentOperationDto,
} from '../dto/onec-payment-response.dto';
import { OnecPortal } from '../type/onec-payment.type';

/**
 * Обмен с 1С бухгалтера: оплаты. 1С ходит сама, ключом обмена портала
 * (`Authorization: Bearer <onecKey>`). Счета в 1С не передаются: 1С только
 * сообщает о поступлениях.
 */
@ApiTags('1С: обмен')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Нет ключа обмена 1С или он неверный' })
@ApiForbiddenResponse({
    description: 'На портале не включены «Счета и оплаты из 1С»',
})
@UseGuards(OnecKeyGuard)
// каждый запрос 1С и ответ на него — в Telegram
@UseInterceptors(OnecTraceInterceptor)
@Controller('onec')
export class OnecPaymentsController {
    constructor(private readonly payments: OnecPaymentService) {}

    @ApiOperation({
        summary: 'Пришла оплата, её исправление или отмена',
        description: [
            'Слать при каждом проведении «Поступления на расчётный счёт» (status: paid) и при отмене проведения (status: cancelled). Ответ сразу, 202, с номером операции; раскладка по счетам идёт в очереди, результат — опросом GET /api/onec/payments/{operationId} раз в 5–10 секунд, пока state = queued.',
            '',
            'Как сервер находит счёт:',
            '1) по расшифровке invoices[] — номер нашего счёта и сумма на него (главный путь); без расшифровки — по номеру из назначения после «№»;',
            '2) под номером может быть несколько версий счёта: выбирается версия, чей остаток равен сумме (допуск копейка); при равных суммах — по дате счёта; если версия одна, а сумма меньше — частичная оплата, больше — переплата (счёт оплачен, менеджер получает предупреждение);',
            '3) поиск сужается по orgInn (наша организация) и ИНН плательщика; без номеров — по ИНН и сумме среди неоплаченных, если такой счёт ровно один;',
            '4) не вышло однозначно — state = unmatched: менеджер получает сообщение со списком версий, оплату привязывают вручную в админке (state станет resolved).',
            '',
            'Повторы и исправления:',
            '— тот же paymentId, тот же status и то же тело — вернётся прежняя операция, ничего не повторится (сеть упала — шлите смело);',
            '— провели, отменили, провели снова (тот же GUID) — операция открывается заново, платёж раскладывается с нуля;',
            '— исправили сумму или расшифровку и перепровели без отмены — то же: прежние доли снимаются, платёж раскладывается заново;',
            '— прежняя операция упала (failed) — та же отправка ставит её в очередь снова.',
            '',
            'Частичные оплаты копятся: два платежа на один счёт — две доли, статус partial до полной суммы. Отмена снимает только доли своего платежа. Один платёж на несколько счетов — по строке расшифровки на каждый.',
            '',
            'Для точного поиска просьба слать orgInn и purpose; номер и сумма в каждой строке invoices[] обязательны. ИНН плательщика может отсутствовать.',
        ].join('\n'),
    })
    @ApiAcceptedResponse({ type: OnecPaymentOperationDto })
    @HttpCode(HttpStatus.ACCEPTED)
    @Post('payments')
    async accept(
        @CurrentOnecPortal() portal: OnecPortal,
        @Body() dto: OnecPaymentRequestDto,
    ): Promise<OnecPaymentOperationDto> {
        return this.payments.accept(portal, dto);
    }

    @ApiOperation({
        summary: 'Чем кончилась операция оплаты',
        description: [
            'state:',
            '— queued — ждёт обработки, опросите позже;',
            '— matched — платёж разложен по счетам (для отмены — доли сняты): какие счета и сколько — в allocations, у каждого id версии счёта для детализации;',
            '— unmatched — счёт не найден или версию нельзя выбрать однозначно; менеджер получил сообщение, привязка вручную в админке; повтор той же отправки не поможет;',
            '— resolved — привязано вручную, allocations заполнены;',
            '— failed — обработка упала, причина в error; повторите ту же отправку.',
            '',
            'Состав оплаченного счёта для документов 1С берите по allocations[].id: GET /api/onec/invoices/{id}. Не ищите счёт по номеру: под номером бывает несколько версий.',
        ].join('\n'),
    })
    @ApiOkResponse({ type: OnecPaymentOperationDto })
    @Get('payments/:operationId')
    async get(
        @CurrentOnecPortal() portal: OnecPortal,
        @Param('operationId', new ParseUUIDPipe()) operationId: string,
    ): Promise<OnecPaymentOperationDto> {
        return this.payments.get(portal, operationId);
    }

    @ApiOperation({
        summary: 'Список принятых оплат',
        description:
            'Операции портала, свежие первыми: сверка «что из отправленного принято и чем кончилось». Фильтры: from — принятые с даты, state — состояние. Пагинация: page с 1, pageSize до 500 (по умолчанию 100); листайте, пока page < pages.',
    })
    @ApiOkResponse({ type: OnecPaymentListDto })
    @Get('payments')
    async list(
        @CurrentOnecPortal() portal: OnecPortal,
        @Query() query: OnecPaymentListQueryDto,
    ): Promise<OnecPaymentListDto> {
        const window = resolvePage(query, ONEC_LIST_PAGE);
        const slice = await this.payments.list(
            portal,
            {
                from: query.from ? new Date(query.from) : null,
                state: query.state ?? null,
            },
            window,
        );
        return pageResult(slice, window);
    }
}
