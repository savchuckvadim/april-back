import { Process, Processor } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bull';
import { CallSource } from '@lib/core/call-context';
import {
    JobNames,
    QueueConcurrencyService,
    QueueNames,
    SalesInvoicePaymentJobData,
    SalesPaymentUnmatchedJobData,
} from '@lib/queue';
import { EVENT_DOCUMENT_MAX_PER_DOMAIN } from '../../constants/event-document-flow.const';
import { EventDocumentWriteError } from '../../lib/event-document-write.error';
import { EventDocumentFlowStatusService } from '../../services/status/event-document-flow-status.service';
import {
    INVOICE_PAYMENT_MAX_SLOT_RETRIES,
    INVOICE_PAYMENT_SLOT_RETRY_DELAY_MS,
} from '../constants/invoice-payment.const';
import { InvoicePaymentUseCase } from '../use-cases/invoice-payment.use-case';

type InvoicePaymentJob = SalesInvoicePaymentJobData & {
    readonly slotRetries?: number;
};

/**
 * Воркер «счёт оплачен» в той же очереди, что поток документов. События одной
 * сделки идут по одному. Защита от повтора и отчёт о сбое в Telegram — как у
 * документов.
 */
@Injectable()
@Processor(QueueNames.EVENT_SALES_DOCUMENT_FLOW)
export class InvoicePaymentProcessor {
    private readonly logger = new Logger(InvoicePaymentProcessor.name);

    constructor(
        private readonly useCase: InvoicePaymentUseCase,
        private readonly concurrency: QueueConcurrencyService,
        private readonly status: EventDocumentFlowStatusService,
    ) {
        this.logger.log('InvoicePaymentProcessor initialized');
    }

    @Process({ name: JobNames.EVENT_SALES_INVOICE_PAYMENT, concurrency: 1 })
    @CallSource(
        `queue:${JobNames.EVENT_SALES_INVOICE_PAYMENT}`,
        'Очередь: оплата счёта',
    )
    async handle(job: Job<InvoicePaymentJob>): Promise<void> {
        const event = job.data;
        const slot = await this.concurrency.acquire({
            queue: QueueNames.EVENT_SALES_DOCUMENT_FLOW,
            domain: event.domain,
            entityKey: `deal:${event.dealId}`,
            maxPerDomain: EVENT_DOCUMENT_MAX_PER_DOMAIN,
            ownerId: event.eventId,
        });
        if (!slot.acquired) {
            await this.requeue(job, slot.reason);
            return;
        }
        try {
            await this.run(event);
        } finally {
            await slot.release();
        }
    }

    /**
     * Спорная оплата: комментарий и сообщение менеджеру. Защита от повтора та
     * же, слот сделки не нужен: в сделке ничего, кроме ленты, не меняется.
     */
    @Process({ name: JobNames.EVENT_SALES_PAYMENT_UNMATCHED, concurrency: 1 })
    @CallSource(
        `queue:${JobNames.EVENT_SALES_PAYMENT_UNMATCHED}`,
        'Очередь: спорная оплата из 1С',
    )
    async handleUnmatched(
        job: Job<SalesPaymentUnmatchedJobData>,
    ): Promise<void> {
        const event = job.data;
        const { domain, eventId, dealId } = event;
        if (!(await this.status.reserve(domain, eventId))) {
            this.logger.warn(
                `[invoice-payment] ${domain}: спорная оплата ${eventId} уже выполнялась — повторная доставка пропущена`,
            );
            return;
        }
        try {
            await this.useCase.notifyUnmatched(event);
        } catch (error) {
            if (!(error instanceof EventDocumentWriteError)) {
                await this.status.release(domain, eventId);
            }
            this.logger.error(
                `[invoice-payment] ${domain}: спорная оплата ${eventId} не записана в сделку ${dealId} — ` +
                    (error instanceof Error ? error.message : String(error)),
                { telegram: true, domain },
            );
            throw error;
        }
    }

    private async run(event: InvoicePaymentJob): Promise<void> {
        const { domain, eventId, dealId } = event;
        if (!(await this.status.reserve(domain, eventId))) {
            this.logger.warn(
                `[invoice-payment] ${domain}: событие ${eventId} уже выполнялось — повторная доставка пропущена`,
            );
            return;
        }
        try {
            await this.useCase.execute(event);
            this.logger.log(
                `[invoice-payment] ${domain}: событие ${eventId} выполнено — сделка ${dealId}, ${event.status}`,
            );
        } catch (error) {
            if (!(error instanceof EventDocumentWriteError)) {
                await this.status.release(domain, eventId);
            }
            this.logger.error(
                `[invoice-payment] ${domain}: событие ${eventId} не выполнено (сделка ${dealId}, счёт № ${event.invoiceNumber}) — ` +
                    (error instanceof Error ? error.message : String(error)),
                { telegram: true, domain },
            );
            throw error;
        }
    }

    private async requeue(
        job: Job<InvoicePaymentJob>,
        reason: string | undefined,
    ): Promise<void> {
        const { domain, eventId } = job.data;
        const retries = (job.data.slotRetries ?? 0) + 1;
        if (retries > INVOICE_PAYMENT_MAX_SLOT_RETRIES) {
            this.logger.error(
                `[invoice-payment] ${domain}: событие ${eventId} не дождалось слота за ${INVOICE_PAYMENT_MAX_SLOT_RETRIES} попыток (${reason}) — оплата в сделке не отмечена`,
                { telegram: true, domain },
            );
            return;
        }
        await job.queue.add(
            JobNames.EVENT_SALES_INVOICE_PAYMENT,
            { ...job.data, slotRetries: retries },
            {
                delay: INVOICE_PAYMENT_SLOT_RETRY_DELAY_MS,
                removeOnComplete: true,
                removeOnFail: true,
            },
        );
    }
}
