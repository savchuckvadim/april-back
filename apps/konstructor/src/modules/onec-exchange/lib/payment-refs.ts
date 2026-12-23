import { normalizeInvoiceNumber } from '@app/konstructor/modules/konstructor-invoice/lib/normalize-invoice-number';
import type { OnecPaymentRecord } from '../type/onec-payment.type';
import {
    extractInvoiceNumberCandidates,
    NUMBER_CANDIDATE_TIER,
    type InvoiceNumberCandidate,
} from './extract-invoice-numbers';

/** Счёт, на который 1С положила (часть) платежа. */
export interface PaymentRef {
    /** Наш номер счёта: как он записан в журнале. */
    readonly number: string;
    /** Сколько платежа на этот счёт; null — 1С не сказала (номер из назначения). */
    readonly sum: number | null;
    /** Дата счёта в 1С, `yyyy-MM-dd`: помогает выбрать версию при равных суммах. */
    readonly date: string | null;
    /** Откуда номер: счёт 1С или назначение платежа. */
    readonly source: 'invoices' | 'purpose';
}

/**
 * Номера выданных счетов, найденные в журнале по кандидатам оплаты:
 * нормализованный номер (`normalizeInvoiceNumber`) → номер, как он записан
 * в журнале.
 */
export type IssuedNumbers = ReadonlyMap<string, string>;

const trimNumber = (value: string | null | undefined): string =>
    (value ?? '').trim().replace(/[.,;:)\]]+$/, '');

const isoDayOrNull = (value: string | null | undefined): string | null => {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec((value ?? '').trim());
    return match ? match[1] : null;
};

/** Назначение платежа: сначала номера за «№»-подобными признаками, затем прочие токены. */
const PURPOSE_TIERS = [
    NUMBER_CANDIDATE_TIER.marked,
    NUMBER_CANDIDATE_TIER.loose,
] as const;

/**
 * На какие счета 1С разложила платёж. Номер считается найденным, только если
 * он есть среди выданных счетов (`issued`, сверка с журналом).
 *
 * 1. Расшифровка 1С (`invoices[]`: номер и сумма по каждому счёту), если в
 *    ней есть хоть один выданный счёт. Тогда берутся все её строки, как
 *    раньше: номер не из журнала даст спор. Повторы номера сливаются, суммы
 *    складываются.
 * 2. Иначе назначение платежа: выданные номера за «№», «сч.», «счёт…»; нет
 *    таких — выданные номера среди прочих токенов. При одном номере на него
 *    идёт вся сумма платежа, при нескольких суммы неизвестны.
 *
 * Пусто — номеров наших счетов в оплате нет: дальше ИНН и сумма.
 */
export const buildPaymentRefs = (
    record: Pick<OnecPaymentRecord, 'invoices' | 'purpose' | 'sum'>,
    issued: IssuedNumbers,
    candidates: readonly InvoiceNumberCandidate[] = extractInvoiceNumberCandidates(
        record,
    ),
): PaymentRef[] => {
    const journalNumber = (number: string): string | null =>
        issued.get(normalizeInvoiceNumber(number)) ?? null;

    const lines = (record.invoices ?? [])
        .map(invoice => ({
            number: trimNumber(invoice.number),
            sum: typeof invoice.sum === 'number' ? invoice.sum : null,
            date: isoDayOrNull(invoice.date),
        }))
        .filter(line => line.number);

    if (lines.some(line => journalNumber(line.number))) {
        const merged = new Map<string, PaymentRef>();
        for (const line of lines) {
            const number = journalNumber(line.number) ?? line.number;
            const key = normalizeInvoiceNumber(number);
            const previous = merged.get(key);
            merged.set(key, {
                number,
                sum:
                    previous && previous.sum !== null && line.sum !== null
                        ? previous.sum + line.sum
                        : (previous?.sum ?? line.sum),
                date: previous?.date ?? line.date,
                source: 'invoices',
            });
        }
        return [...merged.values()];
    }

    for (const tier of PURPOSE_TIERS) {
        const numbers = [
            ...new Set(
                candidates
                    .filter(candidate => candidate.tier === tier)
                    .map(candidate => journalNumber(candidate.number))
                    .filter((number): number is string => number !== null),
            ),
        ];
        if (numbers.length) {
            return numbers.map(number => ({
                number,
                sum: numbers.length === 1 ? record.sum : null,
                date: null,
                source: 'purpose',
            }));
        }
    }
    return [];
};
