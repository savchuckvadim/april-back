import {
    Controller,
    Get,
    Query,
    UseGuards,
    UseInterceptors,
} from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiForbiddenResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
    ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { pageResult, resolvePage } from '@lib/shared';
import { KonstructorInvoiceService } from '@app/konstructor/modules/konstructor-invoice';
import { OnecKeyGuard } from '../guards/onec-key.guard';
import { OnecTraceInterceptor } from '../interceptors/onec-trace.interceptor';
import { CurrentOnecPortal } from '../guards/onec-portal.decorator';
import {
    OnecInvoiceListDto,
    OnecInvoiceListQueryDto,
} from '../dto/onec-invoice.dto';
import { toOnecInvoiceDto } from '../lib/to-onec-invoice-dto';
import { ONEC_LIST_PAGE } from '../lib/onec-list-page';
import { toInvoiceFilter } from '../lib/to-invoice-filter';
import { OnecPortal } from '../type/onec-payment.type';

/**
 * Выданные счета портала: что видит 1С и что удобно смотреть при отладке.
 * Только чтение. Ключ и включение портала те же, что у оплат.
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
export class OnecInvoicesController {
    constructor(private readonly invoices: KonstructorInvoiceService) {}

    @ApiOperation({
        summary: 'Список выданных счетов',
        description:
            'Счета портала из журнала, свежие первыми: номер, поставщик, клиент, сумма, комплект, строки, файл в сделке и статус оплаты. Фильтры: дата, сделка, ИНН клиента, номер, статус.',
    })
    @ApiOkResponse({ type: OnecInvoiceListDto })
    @Get('invoices')
    async list(
        @CurrentOnecPortal() portal: OnecPortal,
        @Query() query: OnecInvoiceListQueryDto,
    ): Promise<OnecInvoiceListDto> {
        const window = resolvePage(query, ONEC_LIST_PAGE);
        const slice = await this.invoices.list(
            portal.portalId,
            toInvoiceFilter(query),
            window,
        );
        return pageResult(slice, window, toOnecInvoiceDto);
    }
}
