/**
 * Событие «счёт оплачен» или «оплата отменена»: бэк конструктора (оплата из
 * 1С, модуль onec-exchange) ставит задание в
 * `QueueNames.EVENT_SALES_DOCUMENT_FLOW`, воркер event-sales двигает
 * основную сделку на «Оплачен», пишет поля оплаты, «ОП История», «ОП KPI»,
 * ленту сделки и личное сообщение ответственному. Тип общий для обеих сторон
 * очереди: приложения монорепо не импортируют код друг друга.
 */

export const SALES_INVOICE_PAYMENT_STATUS = {
    /** Счёт оплачен полностью (с допуском в копейку). */
    paid: 'paid',
    /** Оплачена часть суммы: платежи копятся, стадия не двигается. */
    partial: 'partial',
    /** Оплату сняли (отмена в 1С, перепроведение, отвязка в админке). */
    cancelled: 'cancelled',
} as const;

export type SalesInvoicePaymentStatus =
    (typeof SALES_INVOICE_PAYMENT_STATUS)[keyof typeof SALES_INVOICE_PAYMENT_STATUS];

/** Все оплаченные счета сделки после этой операции. */
export interface SalesDealPaidTotal {
    /** Сумма оплат по всем оплаченным счетам сделки. */
    readonly sum: number;
    /** Дата последней оплаты, `yyyy-MM-dd`. */
    readonly date: string;
}

export interface SalesInvoicePaymentJobData {
    /** Номер события: повтор той же операции 1С второй раз ничего не пишет. */
    readonly eventId: string;
    readonly domain: string;
    /** Основная сделка счёта. */
    readonly dealId: number;
    readonly status: SalesInvoicePaymentStatus;
    /** Ключ счёта в журнале выданных счетов. */
    readonly invoiceId: string;
    readonly invoiceNumber: string;
    /** «№ 112-551: ГАРАНТ-Офис, Интернет 3 ОД, 45 000 ₽». */
    readonly invoiceDescription: string;
    /** Дата поступления из 1С, `yyyy-MM-dd`. */
    readonly paymentDate: string;
    /** Сколько оплачено по этому счёту. */
    readonly paymentSum: number;
    /** null — по сделке не осталось оплаченных счетов. */
    readonly dealPaid: SalesDealPaidTotal | null;
    /** Сумма счёта (в заданиях до 14.12 нет). */
    readonly invoiceSum?: number;
    /** Сколько оплачено по счёту всего после этой операции. */
    readonly invoicePaidSum?: number;
    /** Переплата по счёту; 0 — нет. */
    readonly overpaid?: number;
}

/** Версия счёта, подходящая под спорную оплату. */
export interface SalesPaymentCandidate {
    readonly invoiceId: string;
    readonly number: string;
    readonly version: number;
    /** «№ 112-551: ГАРАНТ-Офис, Интернет 3 ОД, 45 000 ₽». */
    readonly description: string;
    readonly sum: number;
    readonly status: string;
}

/**
 * Спорная оплата: 1С прислала платёж, а версию счёта однозначно определить
 * нельзя (две версии с той же суммой, сумма не совпала ни с одной). В ленту
 * сделки и ответственному уходит, что пришло и какие версии подходят;
 * привязывают в админке «Оплаты из 1С». Ставится, когда все кандидаты в одной
 * сделке.
 */
export interface SalesPaymentUnmatchedJobData {
    readonly eventId: string;
    readonly domain: string;
    readonly dealId: number;
    /** Операция оплаты в конструкторе. */
    readonly operationId: string;
    readonly paymentNumber: string | null;
    /** Дата поступления, `yyyy-MM-dd`. */
    readonly paymentDate: string | null;
    readonly paymentSum: number;
    readonly payerInn: string | null;
    /** Почему не выбрали сами. */
    readonly reason: string;
    readonly candidates: readonly SalesPaymentCandidate[];
}

export const salesPaymentUnmatchedJobId = (eventId: string): string =>
    `sales-payment-unmatched:${eventId}`;

/** Один джоб на событие: повторная постановка того же события не дублируется. */
export const salesInvoicePaymentJobId = (eventId: string): string =>
    `sales-invoice-payment:${eventId}`;
