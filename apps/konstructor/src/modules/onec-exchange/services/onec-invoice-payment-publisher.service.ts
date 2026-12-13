import { Injectable, Logger } from '@nestjs/common';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import {
    SALES_INVOICE_PAYMENT_STATUS,
    SalesDealPaidTotal,
    SalesInvoicePaymentJobData,
    SalesInvoicePaymentStatus,
    SalesPaymentUnmatchedJobData,
    salesInvoicePaymentJobId,
    salesPaymentUnmatchedJobId,
} from '@lib/queue/constants/sales-invoice-payment-job';
import {
    describeIssuedInvoice,
    INVOICE_STATUS,
    InvoicePaymentChange,
    IssuedInvoice,
    KonstructorInvoiceService,
    roundMoney,
    sameMoney,
} from '@app/konstructor/modules/konstructor-invoice';
import { OnecPaymentRecord } from '../type/onec-payment.type';
import { onecTelegram } from '../lib/onec-trace';

const isoDay = (value: Date): string => value.toISOString().slice(0, 10);

/** Итог оплаченных (полностью и частично) счетов сделки; null — оплат не осталось. */
export const dealPaidTotal = (
    paid: readonly IssuedInvoice[],
    fallbackDate: Date,
): SalesDealPaidTotal | null => {
    if (!paid.length) {
        return null;
    }
    const latest = paid.reduce<Date | null>(
        (max, invoice) =>
            invoice.paidAt && (!max || invoice.paidAt > max)
                ? invoice.paidAt
                : max,
        null,
    );
    return {
        sum: roundMoney(
            paid.reduce((acc, invoice) => acc + (invoice.paidSum ?? 0), 0),
        ),
        date: isoDay(latest ?? fallbackDate),
    };
};

const isPaidStatus = (invoice: IssuedInvoice): boolean =>
    invoice.status === INVOICE_STATUS.paid ||
    invoice.status === INVOICE_STATUS.partial;

/**
 * Какое событие отправить по изменению счёта: оплачен, оплачен частично,
 * оплата снята. Ничего не поменялось (статус и сумма те же) — null.
 */
export const paymentStatusOf = (
    change: InvoicePaymentChange,
): SalesInvoicePaymentStatus | null => {
    const { before, after } = change;
    const samePaid = sameMoney(before.paidSum ?? 0, after.paidSum ?? 0);
    if (before.status === after.status && samePaid) {
        return null;
    }
    if (after.status === INVOICE_STATUS.paid) {
        return SALES_INVOICE_PAYMENT_STATUS.paid;
    }
    if (after.status === INVOICE_STATUS.partial) {
        // сумма уменьшилась, а оплата осталась — снятие части, по смыслу частичная
        return SALES_INVOICE_PAYMENT_STATUS.partial;
    }
    return isPaidStatus(before) ? SALES_INVOICE_PAYMENT_STATUS.cancelled : null;
};

const STATUS_TEXT: Record<SalesInvoicePaymentStatus, string> = {
    paid: 'счёт оплачен',
    partial: 'счёт оплачен частично',
    cancelled: 'оплата снята',
};

/**
 * События оплаты в поток продаж event-sales: «счёт оплачен», «оплачен
 * частично», «оплата снята» — по одному на изменившийся счёт; «спорная
 * оплата» — одно на операцию. Номер события — операция, счёт и время приёма
 * операции: повтор того же задания второй раз в сделку ничего не пишет, а
 * перепроведение (операция открыта заново) пишет.
 *
 * Метод бросает исключение, если событие не поставлено: операция помечается
 * упавшей, и очередь повторит её.
 */
@Injectable()
export class OnecInvoicePaymentPublisher {
    private readonly logger = new Logger('1С: обмен');

    constructor(
        private readonly invoices: KonstructorInvoiceService,
        private readonly dispatcher: QueueDispatcherService,
    ) {}

    /** События по всем изменившимся счетам операции. */
    async publishChanges(
        record: OnecPaymentRecord,
        changes: readonly InvoicePaymentChange[],
    ): Promise<number> {
        let published = 0;
        for (const change of changes) {
            const status = paymentStatusOf(change);
            if (!status) continue;
            await this.publish(record, change, status);
            published += 1;
        }
        return published;
    }

    private async publish(
        record: OnecPaymentRecord,
        change: InvoicePaymentChange,
        status: SalesInvoicePaymentStatus,
    ): Promise<void> {
        const invoice = change.after;
        const paymentDate = record.paymentDate ?? new Date();
        const paid = await this.invoices.findPaidByDeal(
            invoice.portalId,
            invoice.dealId,
        );
        const invoicePaidSum = invoice.paidSum ?? 0;
        const overpaid = roundMoney(invoicePaidSum - invoice.sum);
        const event: SalesInvoicePaymentJobData = {
            eventId: `${record.id}:${invoice.id}:${record.receivedAt?.getTime() ?? 0}`,
            domain: invoice.domain,
            dealId: invoice.dealId,
            status,
            invoiceId: invoice.id,
            invoiceNumber: invoice.number,
            invoiceDescription: describeIssuedInvoice(invoice),
            paymentDate: isoDay(paymentDate),
            paymentSum:
                status === SALES_INVOICE_PAYMENT_STATUS.cancelled
                    ? change.released
                    : change.allocated || invoicePaidSum,
            dealPaid: dealPaidTotal(paid, paymentDate),
            invoiceSum: invoice.sum,
            invoicePaidSum,
            overpaid: overpaid > 0.01 ? overpaid : 0,
        };
        await this.dispatcher.dispatch(
            QueueNames.EVENT_SALES_DOCUMENT_FLOW,
            JobNames.EVENT_SALES_INVOICE_PAYMENT,
            event,
            salesInvoicePaymentJobId(event.eventId),
            // без автоповторов: комментарий и сообщение менеджеру задвоились бы
            { attempts: 1 },
        );
        this.logger.log(
            `${event.domain}: событие «${STATUS_TEXT[status]}» ${event.eventId} поставлено в поток продаж (event-sales)` +
                `\nсделка ${event.dealId}, ${event.invoiceDescription} v${invoice.version}` +
                `\nэта операция: ${status === SALES_INVOICE_PAYMENT_STATUS.cancelled ? `снято ${change.released}` : `положено ${change.allocated}`}; оплачено по счёту ${invoicePaidSum} из ${invoice.sum}${event.overpaid ? `, переплата ${event.overpaid}` : ''}` +
                `\nоплачено по сделке: ${event.dealPaid ? `${event.dealPaid.sum} на ${event.dealPaid.date}` : 'ничего (поля оплаты очистятся)'}`,
            onecTelegram(event.domain),
        );
    }

    /**
     * Спорная оплата — в сделку, если все подходящие версии в одной сделке.
     * Иначе сообщать некуда: разбор в админке, строка в Telegram.
     */
    async publishUnmatched(
        record: OnecPaymentRecord,
        candidates: readonly IssuedInvoice[],
        reason: string,
        domain: string | null,
    ): Promise<boolean> {
        const deals = [...new Set(candidates.map(invoice => invoice.dealId))];
        if (deals.length !== 1) {
            this.logger.warn(
                `${domain ?? '?'}: спорная оплата ${record.paymentId} — ${deals.length ? `кандидаты в разных сделках (${deals.join(', ')})` : 'кандидатов нет'}, в сделку не пишем; разбор в админке «Оплаты из 1С»`,
                onecTelegram(domain),
            );
            return false;
        }
        const [first] = candidates;
        const event: SalesPaymentUnmatchedJobData = {
            eventId: `${record.id}:${record.receivedAt?.getTime() ?? 0}`,
            domain: first.domain,
            dealId: deals[0],
            operationId: record.id,
            paymentNumber: record.number,
            paymentDate: record.paymentDate ? isoDay(record.paymentDate) : null,
            paymentSum: record.sum,
            payerInn: record.inn,
            reason,
            candidates: candidates.map(invoice => ({
                invoiceId: invoice.id,
                number: invoice.number,
                version: invoice.version,
                description: describeIssuedInvoice(invoice),
                sum: invoice.sum,
                status: invoice.status,
            })),
        };
        await this.dispatcher.dispatch(
            QueueNames.EVENT_SALES_DOCUMENT_FLOW,
            JobNames.EVENT_SALES_PAYMENT_UNMATCHED,
            event,
            salesPaymentUnmatchedJobId(event.eventId),
            { attempts: 1 },
        );
        this.logger.log(
            `${event.domain}: событие «спорная оплата» ${event.eventId} поставлено в поток продаж — сделка ${event.dealId}, кандидатов ${candidates.length}`,
            onecTelegram(event.domain),
        );
        return true;
    }
}
