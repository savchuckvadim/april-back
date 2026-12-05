import { OnecPaymentInput } from '../type/onec-payment.type';

/** Номер после «№» в назначении платежа: до пробела, запятой или точки с запятой. */
const NUMBER_AFTER_SIGN = /№\s*([^\s,;]+)/g;

/** Хвостовая пунктуация номера: «№ 112-551.» → «112-551». */
const trimNumber = (value: string): string =>
    value.trim().replace(/[.,;:)\]]+$/, '');

/**
 * Номера счетов, по которым искать оплату: сначала из счетов 1С
 * (`invoices[].number` — если бухгалтер вводит счёт с нашим номером), затем из
 * назначения платежа («Оплата по счёту № 112-551 от 01.12.2026»). Без повторов,
 * в порядке появления.
 */
export const extractInvoiceNumbers = (
    input: Pick<OnecPaymentInput, 'invoices' | 'purpose'>,
): string[] => {
    const numbers: string[] = [];
    const push = (value: string | null | undefined): void => {
        const number = trimNumber(value ?? '');
        if (number && !numbers.includes(number)) {
            numbers.push(number);
        }
    };

    for (const invoice of input.invoices ?? []) {
        push(invoice.number);
    }
    for (const match of (input.purpose ?? '').matchAll(NUMBER_AFTER_SIGN)) {
        push(match[1]);
    }
    return numbers;
};
