import { InvoiceFilter } from '@app/konstructor/modules/konstructor-invoice';
import { OnecInvoiceListQueryDto } from '../dto/onec-invoice.dto';

/** Запрос списка счетов от 1С → фильтр журнала: пустые и пробельные значения отбрасываются. */
export const toInvoiceFilter = (
    query: OnecInvoiceListQueryDto,
): InvoiceFilter => ({
    from: query.from ? new Date(query.from) : null,
    dealId: query.dealId ?? null,
    clientInn: query.inn?.trim() || null,
    clientType: query.clientType?.trim() || null,
    number: query.number?.trim() || null,
    status: query.status ?? null,
});
