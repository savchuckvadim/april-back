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
        summary: 'Пришла оплата или её отмена',
        description:
            'Поступление проведено (status: paid) или отменено (cancelled). Ответ сразу, с номером операции: счёт ищется в очереди. Результат — опросом GET onec/payments/{operationId}. Повтор того же платежа (тот же paymentId и status) возвращает прежнюю операцию.',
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
        description:
            'state: queued — ждёт обработки; matched — счёт найден, оплата отмечена; unmatched — счёт не найден, разбор в админке; resolved — привязан руками; failed — обработка упала (причина в error, задание повторится).',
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
            'Последние операции портала, свежие первыми. Фильтр по дате приёма и состоянию.',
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
