import {
    SALES_INVOICE_PAYMENT_STATUS,
    SalesInvoicePaymentJobData,
} from '@lib/queue';

const formatSum = (sum: number): string =>
    `${new Intl.NumberFormat('ru-RU').format(sum)} ₽`;

/** `yyyy-MM-dd` → `dd.MM.yyyy`. */
const formatDay = (day: string): string => day.split('-').reverse().join('.');

const isPaid = (event: SalesInvoicePaymentJobData): boolean =>
    event.status === SALES_INVOICE_PAYMENT_STATUS.paid;

const headline = (event: SalesInvoicePaymentJobData): string =>
    isPaid(event)
        ? `Оплачен счёт ${event.invoiceDescription}`
        : `Оплата по счёту № ${event.invoiceNumber} отменена в 1С`;

const details = (event: SalesInvoicePaymentJobData): string =>
    `Сумма: ${formatSum(event.paymentSum)}, дата поступления ${formatDay(event.paymentDate)}`;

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
