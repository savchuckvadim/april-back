import {
    INVOICE_STATUS,
    InvoiceStatus,
} from '../type/konstructor-invoice.type';

/** Допуск сравнения сумм: копейка. */
export const MONEY_TOLERANCE = 0.01;

/**
 * Округление до копеек, половина копейки вверх: суммы долей складываются без
 * хвостов плавающей точки. Одно правило с документами конструктора.
 */
export { roundMoney } from '@app/konstructor/document-generate/lib/money.util';

/** Суммы равны с допуском в копейку. */
export const sameMoney = (left: number, right: number): boolean =>
    Math.abs(left - right) <= MONEY_TOLERANCE + 1e-9;

/**
 * Статус счёта по оплаченной сумме: покрыта вся сумма (с допуском в
 * копейку) — «оплачен», часть — «частично», ничего — прежний статус без
 * оплаты («выдан» или «отменён»).
 */
export const resolveInvoicePaidStatus = (
    current: InvoiceStatus,
    total: number,
    paidSum: number,
): InvoiceStatus => {
    if (paidSum <= MONEY_TOLERANCE) {
        return current === INVOICE_STATUS.cancelled
            ? INVOICE_STATUS.cancelled
            : INVOICE_STATUS.issued;
    }
    return paidSum >= total - MONEY_TOLERANCE
        ? INVOICE_STATUS.paid
        : INVOICE_STATUS.partial;
};
