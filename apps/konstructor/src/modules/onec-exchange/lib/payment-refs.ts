import type { OnecPaymentRecord } from '../type/onec-payment.type';
import { extractInvoiceNumbers } from './extract-invoice-numbers';

/** Счёт, на который 1С положила (часть) платежа. */
export interface PaymentRef {
    /** Наш номер счёта. */
    readonly number: string;
    /** Сколько платежа на этот счёт; null — 1С не сказала (номер из назначения). */
    readonly sum: number | null;
    /** Дата счёта в 1С, `yyyy-MM-dd`: помогает выбрать версию при равных суммах. */
    readonly date: string | null;
    /** Откуда номер: счёт 1С или назначение платежа. */
    readonly source: 'invoices' | 'purpose';
}

const trimNumber = (value: string | null | undefined): string =>
    (value ?? '').trim().replace(/[.,;:)\]]+$/, '');

const isoDayOrNull = (value: string | null | undefined): string | null => {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec((value ?? '').trim());
    return match ? match[1] : null;
};

/**
 * На какие счета 1С разложила платёж. Главный источник — \`invoices[]\`
 * (расшифровка платежа в 1С: номер и сумма по каждому счёту). Без них —
 * номера из назначения после «№»; при одном номере на него идёт вся сумма
 * платежа, при нескольких суммы неизвестны. Повторы номера сливаются,
 * суммы складываются.
 */
export const buildPaymentRefs = (
    record: Pick<OnecPaymentRecord, 'invoices' | 'purpose' | 'sum'>,
): PaymentRef[] => {
    const fromInvoices = (record.invoices ?? [])
        .map(invoice => ({
            number: trimNumber(invoice.number),
            sum: typeof invoice.sum === 'number' ? invoice.sum : null,
            date: isoDayOrNull(invoice.date),
        }))
        .filter(ref => ref.number);

    if (fromInvoices.length) {
        const merged = new Map<string, PaymentRef>();
        for (const ref of fromInvoices) {
            const previous = merged.get(ref.number);
            merged.set(ref.number, {
                number: ref.number,
                sum:
                    previous && previous.sum !== null && ref.sum !== null
                        ? previous.sum + ref.sum
                        : (previous?.sum ?? ref.sum),
                date: previous?.date ?? ref.date,
                source: 'invoices',
            });
        }
        return [...merged.values()];
    }

    const numbers = extractInvoiceNumbers({
        invoices: [],
        purpose: record.purpose,
    });
    return numbers.map(number => ({
        number,
        sum: numbers.length === 1 ? record.sum : null,
        date: null,
        source: 'purpose',
    }));
};
