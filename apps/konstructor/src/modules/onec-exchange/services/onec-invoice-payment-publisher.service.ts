import { Injectable, Logger } from '@nestjs/common';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import {
    SALES_INVOICE_PAYMENT_STATUS,
    SalesDealPaidTotal,
    SalesInvoicePaymentJobData,
    SalesInvoicePaymentStatus,
    salesInvoicePaymentJobId,
} from '@lib/queue/constants/sales-invoice-payment-job';
import {
    describeIssuedInvoice,
    IssuedInvoice,
    KonstructorInvoiceService,
} from '@app/konstructor/modules/konstructor-invoice';
import { OnecPaymentRecord } from '../type/onec-payment.type';
import { onecTelegram } from '../lib/onec-trace';

const isoDay = (value: Date): string => value.toISOString().slice(0, 10);

/** Итог оплаченных счетов сделки; null — оплаченных не осталось. */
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
        sum: paid.reduce((acc, invoice) => acc + (invoice.paidSum ?? 0), 0),
        date: isoDay(latest ?? fallbackDate),
    };
};

/**
 * Событие «счёт оплачен» (или «оплата отменена») в поток продаж event-sales:
 * по одному на счёт. Номер события — операция 1С и счёт, поэтому повтор
 * задания второй раз в сделку ничего не пишет.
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

    async publish(
        record: OnecPaymentRecord,
        invoice: IssuedInvoice,
        status: SalesInvoicePaymentStatus,
    ): Promise<void> {
        const paymentDate = record.paymentDate ?? new Date();
        const paid = await this.invoices.findPaidByDeal(
            invoice.portalId,
            invoice.dealId,
        );
        const event: SalesInvoicePaymentJobData = {
            eventId: `${record.id}:${invoice.id}`,
            domain: invoice.domain,
            dealId: invoice.dealId,
            status,
            invoiceId: invoice.id,
            invoiceNumber: invoice.number,
            invoiceDescription: describeIssuedInvoice(invoice),
            paymentDate: isoDay(paymentDate),
            paymentSum:
                status === SALES_INVOICE_PAYMENT_STATUS.paid
                    ? (invoice.paidSum ?? record.sum)
                    : record.sum,
            dealPaid: dealPaidTotal(paid, paymentDate),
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
            `${event.domain}: событие «${status === SALES_INVOICE_PAYMENT_STATUS.paid ? 'счёт оплачен' : 'оплата отменена'}» ${event.eventId} поставлено в поток продаж (event-sales)` +
                `\nсделка ${event.dealId}, счёт № ${event.invoiceNumber}, ${event.invoiceDescription}` +
                `\nсумма ${event.paymentSum}, дата ${event.paymentDate}` +
                `\nоплачено по сделке: ${event.dealPaid ? `${event.dealPaid.sum} на ${event.dealPaid.date}` : 'ничего (поля оплаты очистятся)'}`,
            onecTelegram(event.domain),
        );
    }
}
