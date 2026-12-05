/**
 * Событие «счёт оплачен» или «оплата отменена»: бэк конструктора (оплата из
 * 1С, модуль onec-exchange) ставит задание в
 * `QueueNames.EVENT_SALES_DOCUMENT_FLOW`, воркер event-sales двигает
 * основную сделку на «Оплачен», пишет поля оплаты, «ОП История», «ОП KPI»,
 * ленту сделки и личное сообщение ответственному. Тип общий для обеих сторон
 * очереди: приложения монорепо не импортируют код друг друга.
 */

export const SALES_INVOICE_PAYMENT_STATUS = {
    paid: 'paid',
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
}

/** Один джоб на событие: повторная постановка того же события не дублируется. */
export const salesInvoicePaymentJobId = (eventId: string): string =>
    `sales-invoice-payment:${eventId}`;
