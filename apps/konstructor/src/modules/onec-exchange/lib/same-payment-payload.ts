import type { OnecPaymentInput } from '../type/onec-payment.type';

const text = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : '';

const money = (value: unknown): string => {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) ? parsed.toFixed(2) : '';
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Каноническая форма платежа: поля, от которых зависит раскладка по счетам.
 * Порядок счетов в расшифровке не важен.
 */
const canonical = (payload: unknown): string => {
    const raw = isRecord(payload) ? payload : {};
    const invoices = Array.isArray(raw.invoices) ? raw.invoices : [];
    return JSON.stringify([
        text(raw.paymentId),
        text(raw.status),
        text(raw.number),
        text(raw.date).slice(0, 10),
        text(raw.inn),
        text(raw.orgInn),
        money(raw.sum),
        text(raw.purpose),
        invoices
            .filter(isRecord)
            .map(invoice => [
                text(invoice.number),
                text(invoice.date).slice(0, 10),
                money(invoice.sum),
                text(invoice.onecId),
            ])
            .sort((left, right) =>
                left.join('|').localeCompare(right.join('|')),
            ),
    ]);
};

/**
 * Тот же ли это платёж, что уже записан. 1С шлёт `paid` на каждое
 * проведение документа: если бухгалтер исправил сумму или расшифровку и
 * перепровёл, придёт тот же GUID с другим телом, и операцию надо разобрать
 * заново. Тело то же — обычный повтор.
 */
export const samePaymentPayload = (
    stored: unknown,
    input: OnecPaymentInput,
): boolean => canonical(stored) === canonical(input);
