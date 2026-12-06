import { IssuedInvoice } from '@app/konstructor/modules/konstructor-invoice';
import { OnecInvoiceDto } from '../dto/onec-invoice.dto';

const day = (value: Date): string => value.toISOString().slice(0, 10);

/** Счёт журнала для 1С и отладки: даты строками, без служебных полей. */
export const toOnecInvoiceDto = (invoice: IssuedInvoice): OnecInvoiceDto => ({
    id: invoice.id,
    number: invoice.number,
    issuedAt: day(invoice.issuedAt),
    dealId: invoice.dealId,
    variantSmartId: invoice.variantSmartId,
    providerName: invoice.providerName,
    providerInn: invoice.providerInn,
    clientInn: invoice.clientInn,
    clientName: invoice.clientName,
    clientType: invoice.clientType,
    sum: invoice.sum,
    setKind: invoice.setKind,
    setIndex: invoice.setIndex,
    complectTitle: invoice.complectTitle,
    contractType: invoice.contractType,
    supplyTitle: invoice.supplyTitle,
    rows: invoice.rows.map(row => ({ ...row })),
    fileUrl: invoice.fileUrl,
    status: invoice.status,
    paidAt: invoice.paidAt ? day(invoice.paidAt) : null,
    paidSum: invoice.paidSum,
});
