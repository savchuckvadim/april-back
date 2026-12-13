import { OnecPaymentInput, OnecPaymentRecord } from '../type/onec-payment.type';

/**
 * Журнал обмена с 1С в Telegram: каждый запрос 1С, приём, обработка в
 * очереди и событие в поток продаж. Здесь только тексты; отправляет логгер
 * по флагу `{ telegram: true }` (см. {@link onecTelegram}).
 */

/** Метаданные записи: форс-отправка в Telegram и домен для фильтра в ClickHouse. */
export const onecTelegram = (domain?: string | null) => ({
    telegram: true,
    domain: domain ?? undefined,
    onec: true,
});

/** Длинные строки (назначение платежа, тела ответов) режутся, чтобы сообщение читалось. */
const cut = (value: string, max = 200): string =>
    value.length > max ? `${value.slice(0, max)}…` : value;

const money = (value: number | null | undefined): string =>
    typeof value === 'number' && Number.isFinite(value)
        ? `${value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽`
        : '—';

const day = (value: Date | null): string =>
    value ? value.toISOString().slice(0, 10) : '—';

type PaymentLike = Pick<
    OnecPaymentInput,
    | 'paymentId'
    | 'status'
    | 'number'
    | 'inn'
    | 'sum'
    | 'purpose'
    | 'orgInn'
    | 'invoices'
> & { readonly date?: string | null };

/** Платёж 1С одной строкой: что прислали и по чему будем искать счёт. */
export const describeOnecPayment = (payment: PaymentLike): string => {
    const numbers = (payment.invoices ?? [])
        .map(invoice => invoice.number?.trim())
        .filter(Boolean);
    return [
        `платёж ${payment.paymentId} (${payment.status})`,
        `сумма ${money(payment.sum)}`,
        `№ поступления ${payment.number || '—'} от ${payment.date || '—'}`,
        `ИНН плательщика ${payment.inn || '—'}`,
        `наш ИНН ${payment.orgInn || '—'}`,
        `счета 1С: ${numbers.length ? numbers.join(', ') : '—'}`,
        `назначение: «${cut(payment.purpose?.trim() || '—')}»`,
    ].join('\n');
};

/** Строка операции для журнала обработки. */
export const describeOnecRecord = (record: OnecPaymentRecord): string =>
    describeOnecPayment({
        ...record,
        date: day(record.paymentDate),
    });

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Значение из тела в текст: строки и числа как есть, остальное — JSON. */
const text = (value: unknown): string =>
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
        ? String(value)
        : JSON.stringify(value);

/** Операция оплаты из ответа: номер, состояние, счёт, причина сбоя. */
const describeOperationBody = (body: Record<string, unknown>): string => {
    const invoice = isRecord(body.invoice) ? body.invoice : null;
    return [
        `операция ${text(body.operationId)}`,
        `state ${text(body.state)}`,
        body.matchType ? `найдена по ${text(body.matchType)}` : null,
        invoice
            ? `счёт № ${text(invoice.number)}, сделка ${text(invoice.dealId)}`
            : null,
        body.error ? `ошибка: ${cut(text(body.error))}` : null,
    ]
        .filter(Boolean)
        .join(', ');
};

/** Что 1С получила в ответ: операция, страница списка или что-то иное. */
export const describeOnecResponse = (body: unknown): string => {
    if (isRecord(body) && 'operationId' in body) {
        return describeOperationBody(body);
    }
    if (isRecord(body) && Array.isArray(body.items)) {
        const items = body.items as unknown[];
        const states = items
            .filter(isRecord)
            .map(item => item.state ?? item.status)
            .filter(Boolean);
        const tally = states.reduce<Record<string, number>>((acc, state) => {
            const key = text(state);
            acc[key] = (acc[key] ?? 0) + 1;
            return acc;
        }, {});
        const tallyText = Object.entries(tally)
            .map(([state, count]) => `${state} ${count}`)
            .join(', ');
        return `${items.length} из ${text(body.total)}, стр. ${text(body.page)}/${text(body.pages)}${tallyText ? ` (${tallyText})` : ''}`;
    }
    if (body === undefined || body === null) return 'пусто';
    return cut(JSON.stringify(body), 300);
};

/** Что 1С прислала: тело POST платежа или параметры GET. */
export const describeOnecRequest = (
    method: string,
    body: unknown,
    query: unknown,
    params: unknown,
): string => {
    if (method === 'POST' && isRecord(body) && 'paymentId' in body) {
        return describeOnecPayment(body as unknown as PaymentLike);
    }
    const parts: string[] = [];
    if (isRecord(params) && Object.keys(params).length) {
        parts.push(cut(JSON.stringify(params), 200));
    }
    if (isRecord(query) && Object.keys(query).length) {
        parts.push(`фильтр ${cut(JSON.stringify(query), 300)}`);
    }
    if (method !== 'GET' && body !== undefined && !parts.length) {
        parts.push(`тело ${cut(JSON.stringify(body), 400)}`);
    }
    return parts.length ? parts.join('; ') : 'без параметров';
};

/** Текст ошибки ответа, вместе со списком полей, не прошедших проверку. */
export const describeOnecError = (error: unknown): string => {
    if (isRecord(error) && typeof error.getResponse === 'function') {
        const response = (error.getResponse as () => unknown)();
        if (isRecord(response) && Array.isArray(response.message)) {
            return cut(response.message.map(String).join('; '), 600);
        }
        if (isRecord(response) && response.message) {
            return cut(text(response.message), 600);
        }
    }
    return cut(error instanceof Error ? error.message : String(error), 600);
};

/** HTTP-код ошибки: у Nest-исключений свой, остальное — 500. */
export const onecErrorStatus = (error: unknown): number =>
    isRecord(error) && typeof error.getStatus === 'function'
        ? Number((error.getStatus as () => number)())
        : 500;
