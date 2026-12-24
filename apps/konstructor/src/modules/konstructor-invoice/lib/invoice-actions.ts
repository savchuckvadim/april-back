import {
    INVOICE_ACTION_DENIAL,
    INVOICE_STATUS,
    InvoiceActionDenial,
    InvoiceActionFlags,
    IssuedInvoice,
} from '../type/konstructor-invoice.type';

/** Статусы, при которых по счёту есть оплата: аннулировать его нельзя. */
const PAID_STATUSES: readonly string[] = [
    INVOICE_STATUS.paid,
    INVOICE_STATUS.partial,
];

/**
 * Можно ли аннулировать счёт. Нельзя, если он уже аннулирован, оплачен
 * полностью или частично, либо у него есть активные доли платежей 1С
 * (`hasActiveAllocations`): аннулирование не должно прятать полученные деньги.
 */
export const cancelDenial = (
    invoice: Pick<IssuedInvoice, 'status'>,
    hasActiveAllocations: boolean,
): InvoiceActionDenial | null => {
    if (invoice.status === INVOICE_STATUS.cancelled) {
        return INVOICE_ACTION_DENIAL.alreadyCancelled;
    }
    if (hasActiveAllocations || PAID_STATUSES.includes(invoice.status)) {
        return INVOICE_ACTION_DENIAL.hasPayments;
    }
    return null;
};

/** Вернуть в работу можно только аннулированный счёт. */
export const restoreDenial = (
    invoice: Pick<IssuedInvoice, 'status'>,
): InvoiceActionDenial | null =>
    invoice.status === INVOICE_STATUS.cancelled
        ? null
        : INVOICE_ACTION_DENIAL.notCancelled;

/**
 * Удалить можно только аннулированный счёт без истории оплат: ни одной доли
 * платежа (ни активной, ни снятой) и ни одной операции 1С, ссылающейся на
 * него. Иначе удаление стёрло бы долю каскадом, а у операции оставило пустую
 * ссылку.
 */
export const removeDenial = (
    invoice: Pick<IssuedInvoice, 'status'>,
    hasPaymentHistory: boolean,
): InvoiceActionDenial | null => {
    if (invoice.status !== INVOICE_STATUS.cancelled) {
        return INVOICE_ACTION_DENIAL.notCancelled;
    }
    return hasPaymentHistory ? INVOICE_ACTION_DENIAL.hasHistory : null;
};

/** Доступные действия: по правилам выше, одним набором флагов. */
export const resolveInvoiceActions = (
    invoice: Pick<IssuedInvoice, 'status'>,
    hasActiveAllocations: boolean,
    hasPaymentHistory: boolean,
): InvoiceActionFlags => ({
    canCancel: cancelDenial(invoice, hasActiveAllocations) === null,
    canRestore: restoreDenial(invoice) === null,
    canRemove: removeDenial(invoice, hasPaymentHistory) === null,
});

/** Текст отказа для менеджера (идёт в ответ 409 / 404). */
export const describeActionDenial = (
    denial: InvoiceActionDenial,
    number: string,
): string => {
    switch (denial) {
        case INVOICE_ACTION_DENIAL.notFound:
            return 'Счёт не найден';
        case INVOICE_ACTION_DENIAL.hasPayments:
            return `По счёту № ${number} есть оплата из 1С: сначала её нужно отменить в 1С`;
        case INVOICE_ACTION_DENIAL.hasHistory:
            return `У счёта № ${number} есть история оплат: его можно только аннулировать`;
        case INVOICE_ACTION_DENIAL.alreadyCancelled:
            return `Счёт № ${number} уже аннулирован`;
        case INVOICE_ACTION_DENIAL.notCancelled:
            return `Счёт № ${number} не аннулирован: вернуть в работу или удалить можно только аннулированный счёт`;
    }
};
