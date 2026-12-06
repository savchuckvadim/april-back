import { Controller, Get, Query } from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { Role, Roles } from '@lib/auth';
import { pageResult, resolvePage } from '@lib/shared';
import {
    InvoiceFilter,
    KonstructorInvoiceService,
} from '@app/konstructor/modules/konstructor-invoice';
import { toInvoiceFilter } from '@app/konstructor/modules/onec-exchange/lib/to-invoice-filter';
import { toOnecInvoiceDto } from '@app/konstructor/modules/onec-exchange/lib/to-onec-invoice-dto';
import {
    AdminInvoiceDealListDto,
    AdminInvoiceListDto,
    AdminInvoicesQueryDto,
} from '../dto/admin-invoices.dto';
import { toAdminInvoiceDeal } from '../lib/to-admin-invoice-deal';

/** Страницы по умолчанию: сделок на странице меньше, у каждой есть свои счета. */
const FLAT_PAGE = { pageSize: 50, maxPageSize: 200 };
const DEAL_PAGE = { pageSize: 20, maxPageSize: 100 };

const toFilter = (query: AdminInvoicesQueryDto): InvoiceFilter => ({
    ...toInvoiceFilter(query),
    to: query.to ? new Date(query.to) : null,
});

/**
 * Журнал выданных счетов конструктора для админки: выставленные счета портала
 * списком или по сделкам, с фильтрами и страницами. Только чтение.
 * Доступ — SUPER_USER.
 */
@ApiTags('Admin Konstructor Invoices')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/konstructor/invoices')
export class AdminInvoicesController {
    constructor(private readonly invoices: KonstructorInvoiceService) {}

    @Get()
    @ApiOperation({
        summary: 'Выданные счета портала',
        description:
            'Счета журнала, свежие первыми. Фильтры: даты, сделка, ИНН и тип клиента, номер, статус.',
    })
    @ApiOkResponse({ type: AdminInvoiceListDto })
    async list(
        @Query() query: AdminInvoicesQueryDto,
    ): Promise<AdminInvoiceListDto> {
        const window = resolvePage(query, FLAT_PAGE);
        const slice = await this.invoices.list(
            query.portalId,
            toFilter(query),
            window,
        );
        return pageResult(slice, window, toOnecInvoiceDto);
    }

    @Get('deals')
    @ApiOperation({
        summary: 'Выданные счета портала по сделкам',
        description:
            'Страница считается по сделкам: свежие первыми, у каждой сделки её счета (под фильтром) и итоги по сумме и оплатам. Фильтры те же.',
    })
    @ApiOkResponse({ type: AdminInvoiceDealListDto })
    async listByDeal(
        @Query() query: AdminInvoicesQueryDto,
    ): Promise<AdminInvoiceDealListDto> {
        const window = resolvePage(query, DEAL_PAGE);
        const slice = await this.invoices.listByDeal(
            query.portalId,
            toFilter(query),
            window,
        );
        return pageResult(slice, window, toAdminInvoiceDeal);
    }
}
