import { IssuedInvoice } from '../type/konstructor-invoice.type';

/**
 * Менеджер счёта для 1С: тот, чьё имя напечатано в счёте (ответственный
 * сделки, `managerUserId`). У строк до 23.12 и у счетов старых фронтов его
 * нет: менеджером считается тот, кто выставил счёт (`userId`), как раньше.
 */
export const invoiceManagerId = (
    invoice: Pick<IssuedInvoice, 'userId' | 'managerUserId'>,
): number | null => invoice.managerUserId ?? invoice.userId ?? null;
