import { InvoiceDealGroup } from '@app/konstructor/modules/konstructor-invoice';
import { toOnecInvoiceDto } from '@app/konstructor/modules/onec-exchange/lib/to-onec-invoice-dto';
import { AdminInvoiceDealDto } from '../dto/admin-invoices.dto';

/** Группа счетов сделки → ответ админки: даты строками, счета в виде ответа 1С. */
export const toAdminInvoiceDeal = (
    group: InvoiceDealGroup,
): AdminInvoiceDealDto => ({
    dealId: group.dealId,
    clientName: group.clientName,
    clientInn: group.clientInn,
    clientType: group.clientType,
    providerName: group.providerName,
    lastIssuedAt: group.lastIssuedAt.toISOString().slice(0, 10),
    totalSum: group.totalSum,
    paidSum: group.paidSum,
    issuedCount: group.issuedCount,
    paidCount: group.paidCount,
    invoices: group.invoices.map(toOnecInvoiceDto),
});
