import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PageSlice, PageWindow } from '@lib/shared';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import {
    InvoiceCancelledError,
    KonstructorInvoiceService,
} from '@app/konstructor/modules/konstructor-invoice';
import { OnecPaymentRepository } from '../repositories/onec-payment.repository';
import {
    ONEC_PAYMENT_STATE,
    OnecPaymentInput,
    OnecPaymentFilter,
    OnecPaymentRecord,
    OnecPortal,
} from '../type/onec-payment.type';
import {
    OnecMatchedInvoiceDto,
    OnecPaymentAllocationDto,
    OnecPaymentOperationDto,
} from '../dto/onec-payment-response.dto';
import { describeOnecRecord, onecTelegram } from '../lib/onec-trace';

/** Повторы задания: Битрикс или база могли моргнуть. */
export const ONEC_PAYMENT_JOB_OPTIONS = {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5_000 },
} as const;

/** Задание очереди: строка операции, которую обработать. */
export interface OnecPaymentJob {
    readonly operationId: string;
    /** Домен портала — для журнала обмена в Telegram; в старых заданиях нет. */
    readonly domain?: string;
}

const toIso = (value: Date | null): string | null =>
    value ? value.toISOString() : null;

/**
 * Приём оплат из 1С. Запрос 1С не ждёт обработки: платёж записывается
 * строкой операции, задание уходит в очередь `onec-payments`, 1С сразу
 * получает номер операции и опрашивает его.
 *
 * Повтор того же платежа (тот же GUID и статус) новую операцию не создаёт:
 * возвращается прежняя. Прежняя упала — задание ставится заново.
 */
@Injectable()
export class OnecPaymentService {
    private readonly logger = new Logger(OnecPaymentService.name);

    constructor(
        private readonly payments: OnecPaymentRepository,
        private readonly invoices: KonstructorInvoiceService,
        private readonly dispatcher: QueueDispatcherService,
    ) {}

    async accept(
        portal: OnecPortal,
        input: OnecPaymentInput,
    ): Promise<OnecPaymentOperationDto> {
        const { record, created, reopened } = await this.payments.accept(
            portal.portalId,
            input,
        );
        const requeued = !created && record.state === ONEC_PAYMENT_STATE.failed;
        if (created || reopened || requeued) {
            await this.enqueue(record.id, portal.domain);
        }
        this.logger.log(
            `${portal.domain}: приём оплаты 1С — ${
                created
                    ? `новая операция ${record.id}, в очереди`
                    : reopened
                      ? `повторное проведение или исправленный документ (после «${record.status}» был противоположный статус либо изменилось тело) — операция ${record.id} открыта заново, платёж раскладывается с нуля, в очереди`
                      : requeued
                        ? `повтор упавшей операции ${record.id} (${record.error ?? 'без причины'}) — в очереди заново`
                        : `повтор: прежняя операция ${record.id}, state ${record.state}, новой не создано`
            }\n${describeOnecRecord(record)}`,
            onecTelegram(portal.domain),
        );
        return this.toOperation(record);
    }

    async get(
        portal: OnecPortal,
        operationId: string,
    ): Promise<OnecPaymentOperationDto> {
        const record = await this.payments.findForPortal(
            portal.portalId,
            operationId,
        );
        if (!record) {
            throw new NotFoundException(`Операция ${operationId} не найдена`);
        }
        return this.toOperation(record);
    }

    async list(
        portal: OnecPortal,
        filter: OnecPaymentFilter,
        window: PageWindow,
    ): Promise<PageSlice<OnecPaymentOperationDto>> {
        const slice = await this.payments.list(portal.portalId, filter, window);
        return {
            items: await Promise.all(
                slice.items.map(record => this.toOperation(record)),
            ),
            total: slice.total,
        };
    }

    /** Строки операций для админки: с телом платежа, без перевода в ответ 1С. */
    async listRecords(
        portalId: number,
        filter: OnecPaymentFilter,
        window: PageWindow,
    ): Promise<PageSlice<OnecPaymentRecord>> {
        return this.payments.list(portalId, filter, window);
    }

    async findRecord(operationId: string): Promise<OnecPaymentRecord | null> {
        return this.payments.findById(operationId);
    }

    /** Операция в том виде, в каком её видит 1С. */
    async operationOf(
        record: OnecPaymentRecord,
    ): Promise<OnecPaymentOperationDto> {
        return this.toOperation(record);
    }

    /**
     * Временная ручка backfill: оплаты, найденные до 14.12 (без долей),
     * получают долю на свой счёт — сумма из отметки счёта, без неё сумма
     * платежа. Отменённые позже и уже разложенные пропускаются. Событий в
     * сделку нет: отметки там уже стоят.
     */
    async backfillAllocations(portalId: number): Promise<{
        readonly allocated: number;
        readonly skipped: number;
    }> {
        const records = await this.payments.findMatchedPaid(portalId);
        let allocated = 0;
        let skipped = 0;
        for (const record of records) {
            const active = await this.invoices.findActiveAllocationsByPayment(
                portalId,
                record.paymentId,
            );
            const cancelled = await this.payments.hasCancelSince(
                portalId,
                record.paymentId,
                record.receivedAt,
            );
            const invoice = record.invoiceId
                ? await this.invoices.findById(record.invoiceId)
                : null;
            if (active.length || cancelled || !invoice) {
                skipped += 1;
                continue;
            }
            try {
                await this.invoices.reallocate(null, [
                    {
                        portalId,
                        operationId: record.id,
                        paymentId: record.paymentId,
                        invoiceId: invoice.id,
                        sum: invoice.paidSum ?? record.sum,
                        paymentDate: record.paymentDate,
                    },
                ]);
            } catch (error) {
                // счёт аннулировали: его пропускаем, остальные раскладываем
                if (error instanceof InvoiceCancelledError) {
                    skipped += 1;
                    continue;
                }
                throw error;
            }
            allocated += 1;
        }
        return { allocated, skipped };
    }

    private async enqueue(operationId: string, domain: string): Promise<void> {
        const job: OnecPaymentJob = { operationId, domain };
        await this.dispatcher.dispatch(
            QueueNames.ONEC_PAYMENTS,
            JobNames.ONEC_PAYMENT_PROCESS,
            job,
            // свой id на каждый запуск: упавшее задание Bull хранит, и тот же id
            // при перезапуске после ошибки не поставился бы. Дублей нет: задание
            // ставится только для новой операции или упавшей.
            `onec-payment:${operationId}:${Date.now()}`,
            ONEC_PAYMENT_JOB_OPTIONS,
        );
    }

    private async toOperation(
        record: OnecPaymentRecord,
    ): Promise<OnecPaymentOperationDto> {
        return {
            operationId: record.id,
            paymentId: record.paymentId,
            status: record.status,
            state: record.state,
            matchType: record.matchType,
            invoice: await this.invoiceOf(record.invoiceId),
            allocations: await this.allocationsOf(record.id),
            error: record.error,
            receivedAt: toIso(record.receivedAt),
            processedAt: toIso(record.processedAt),
        };
    }

    /** Счёт операции; строку журнала могли удалить по сроку хранения. */
    private async invoiceOf(
        invoiceId: string | null,
    ): Promise<OnecMatchedInvoiceDto | null> {
        if (!invoiceId) {
            return null;
        }
        const invoice = await this.invoices.findById(invoiceId);
        return invoice
            ? {
                  id: invoice.id,
                  number: invoice.number,
                  version: invoice.version,
                  dealId: invoice.dealId,
                  sum: invoice.sum,
              }
            : null;
    }

    /** Активные доли операции со счётом каждой: версия, сделка, статус. */
    private async allocationsOf(
        operationId: string,
    ): Promise<OnecPaymentAllocationDto[]> {
        const allocations =
            await this.invoices.findActiveAllocationsByOperation(operationId);
        const result: OnecPaymentAllocationDto[] = [];
        for (const allocation of allocations) {
            const invoice = await this.invoices.findById(allocation.invoiceId);
            if (!invoice) continue;
            result.push({
                id: invoice.id,
                number: invoice.number,
                version: invoice.version,
                dealId: invoice.dealId,
                sum: invoice.sum,
                allocated: allocation.sum,
                invoiceStatus: invoice.status,
            });
        }
        return result;
    }
}
