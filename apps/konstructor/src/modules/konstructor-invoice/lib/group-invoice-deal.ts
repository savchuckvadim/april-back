import {
    INVOICE_STATUS,
    InvoiceDealGroup,
    IssuedInvoice,
} from '../type/konstructor-invoice.type';

/**
 * Счета одной сделки → группа с шапкой и итогами. Счета приходят свежими
 * первыми: шапка (клиент, поставщик, тип) берётся из первого. Сумма сделки
 * считает счета без отменённых. Пустой список даёт null.
 */
export const groupInvoiceDeal = (
    invoices: readonly IssuedInvoice[],
): InvoiceDealGroup | null => {
    const head = invoices[0];
    if (!head) {
        return null;
    }
    const active = invoices.filter(
        invoice => invoice.status !== INVOICE_STATUS.cancelled,
    );
    const paid = invoices.filter(
        invoice => invoice.status === INVOICE_STATUS.paid,
    );
    return {
        dealId: head.dealId,
        clientName: head.clientName,
        clientInn: head.clientInn,
        clientType: head.clientType,
        providerName: head.providerName,
        lastIssuedAt: head.issuedAt,
        totalSum: active.reduce((acc, invoice) => acc + invoice.sum, 0),
        paidSum: paid.reduce((acc, invoice) => acc + (invoice.paidSum ?? 0), 0),
        issuedCount: invoices.length,
        paidCount: paid.length,
        invoices,
    };
};
