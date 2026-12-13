import {
    SALES_INVOICE_PAYMENT_STATUS,
    SalesInvoicePaymentJobData,
    SalesPaymentUnmatchedJobData,
} from '@lib/queue';

const formatSum = (sum: number): string =>
    `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(sum)} ₽`;

/** `yyyy-MM-dd` → `dd.MM.yyyy`. */
const formatDay = (day: string): string => day.split('-').reverse().join('.');

const headline = (event: SalesInvoicePaymentJobData): string => {
    switch (event.status) {
        case SALES_INVOICE_PAYMENT_STATUS.paid:
            return `Оплачен счёт ${event.invoiceDescription}`;
        case SALES_INVOICE_PAYMENT_STATUS.partial:
            return `Частично оплачен счёт ${event.invoiceDescription}`;
        default:
            return `Оплата по счёту № ${event.invoiceNumber} снята в 1С`;
    }
};

/** Сколько оплачено по счёту всего и сколько осталось: у частичной и при переплате. */
const totals = (event: SalesInvoicePaymentJobData): string | null => {
    if (
        typeof event.invoiceSum !== 'number' ||
        typeof event.invoicePaidSum !== 'number'
    ) {
        return null;
    }
    if (event.status === SALES_INVOICE_PAYMENT_STATUS.partial) {
        const rest = Math.max(0, event.invoiceSum - event.invoicePaidSum);
        return `Всего по счёту оплачено ${formatSum(event.invoicePaidSum)} из ${formatSum(event.invoiceSum)}, остаток ${formatSum(rest)}`;
    }
    if (event.overpaid) {
        return `Переплата по счёту: ${formatSum(event.overpaid)} (оплачено ${formatSum(event.invoicePaidSum)} при сумме ${formatSum(event.invoiceSum)})`;
    }
    return null;
};

const details = (event: SalesInvoicePaymentJobData): string =>
    [
        `${event.status === SALES_INVOICE_PAYMENT_STATUS.cancelled ? 'Снято' : 'Сумма'}: ${formatSum(event.paymentSum)}, дата поступления ${formatDay(event.paymentDate)}`,
        totals(event),
    ]
        .filter(Boolean)
        .join('\n');

/** Комментарий в ленту сделки. */
export const buildInvoicePaymentComment = (
    event: SalesInvoicePaymentJobData,
): string => `[B]${headline(event)}[/B]\n${details(event)}`;

/** Личное сообщение ответственному менеджеру, со ссылкой на сделку. */
export const buildInvoicePaymentMessage = (
    event: SalesInvoicePaymentJobData,
): string =>
    `${buildInvoicePaymentComment(event)}\n` +
    `[URL=https://${event.domain}/crm/deal/details/${event.dealId}/]Открыть сделку[/URL]`;

const STATUS_RU: Record<string, string> = {
    issued: 'не оплачен',
    partial: 'оплачен частично',
    paid: 'оплачен',
    cancelled: 'отменён',
};

/**
 * Спорная оплата — в ленту сделки: что пришло из 1С, почему сервер не выбрал
 * счёт сам, какие версии подходят и что делать.
 */
export const buildPaymentUnmatchedComment = (
    event: SalesPaymentUnmatchedJobData,
): string =>
    [
        '[B]Пришла оплата из 1С, но счёт однозначно определить нельзя[/B]',
        `Сумма: ${formatSum(event.paymentSum)}${event.paymentNumber ? `, поступление № ${event.paymentNumber}` : ''}${event.paymentDate ? ` от ${formatDay(event.paymentDate)}` : ''}${event.payerInn ? `, ИНН плательщика ${event.payerInn}` : ''}`,
        `Почему: ${event.reason}`,
        'Подходящие версии счёта:',
        ...event.candidates.map(
            candidate =>
                `— ${candidate.description} (версия ${candidate.version}, ${STATUS_RU[candidate.status] ?? candidate.status})`,
        ),
        'Какую версию оплатил клиент, отметьте в админке «Оплаты из 1С» (или сообщите администратору).',
    ].join('\n');

export const buildPaymentUnmatchedMessage = (
    event: SalesPaymentUnmatchedJobData,
): string =>
    `${buildPaymentUnmatchedComment(event)}\n` +
    `[URL=https://${event.domain}/crm/deal/details/${event.dealId}/]Открыть сделку[/URL]`;
