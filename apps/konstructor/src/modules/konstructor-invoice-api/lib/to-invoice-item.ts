import {
    InvoiceActionFlags,
    IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';
import type { InvoicePayLinkState } from '../../invoice-pay-link';
import { KonstructorInvoiceItemDto } from '../dto/invoice-api.dto';

const isoOrNull = (date: Date | null): string | null =>
    date ? date.toISOString() : null;

const NO_PAY_LINK: InvoicePayLinkState = {
    payLink: null,
    payLinkAvailable: false,
};

/** Счёт журнала и его действия в элемент ответа вкладки «Счета». */
export const toInvoiceItem = (
    invoice: IssuedInvoice,
    actions: InvoiceActionFlags,
    payLink: InvoicePayLinkState = NO_PAY_LINK,
): KonstructorInvoiceItemDto => ({
    id: invoice.id,
    number: invoice.number,
    version: invoice.version,
    superseded: invoice.supersededAt !== null,
    issuedAt: invoice.issuedAt.toISOString(),
    dealId: invoice.dealId,
    variantSmartId: invoice.variantSmartId,
    setKind: invoice.setKind,
    setIndex: invoice.setIndex,
    complectTitle: invoice.complectTitle,
    supplyTitle: invoice.supplyTitle,
    contractType: invoice.contractType,
    clientType: invoice.clientType,
    clientInn: invoice.clientInn,
    clientName: invoice.clientName,
    providerName: invoice.providerName,
    providerInn: invoice.providerInn,
    sum: invoice.sum,
    rows: invoice.rows.map(row => ({
        name: row.name,
        quantity: row.quantity,
        sum: row.sum,
    })),
    fileUrl: invoice.fileUrl,
    status: invoice.status,
    paidAt: isoOrNull(invoice.paidAt),
    paidSum: invoice.paidSum,
    cancelledAt: isoOrNull(invoice.cancelledAt),
    canCancel: actions.canCancel,
    canRestore: actions.canRestore,
    // счёт с выданной ссылкой на оплату удалить нельзя (ссылка принимает деньги)
    canRemove: actions.canRemove && payLink.payLink === null,
    payLink: payLink.payLink,
    payLinkAvailable: payLink.payLinkAvailable,
});
