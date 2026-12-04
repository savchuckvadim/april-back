import { Process, Processor } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bull';
import {
    annotateCallContext,
    CallSource,
    runAsInteractive,
} from '@lib/core/call-context';
import { JobNames, QueueNames } from '@lib/queue';
import {
    EventReportJournalStore,
    KPI_RESEND_STATUS,
    KpiResendJobData,
    KpiResendResult,
    KpiResendState,
    KpiResendStatus,
    KpiResendStore,
} from '@lib/event-report-flow';
import { EVENT_FLOW_BITRIX_TIMEOUT_MS } from '../constants/event-flow.const';
import {
    KPI_RESEND_MESSAGE,
    KpiResendError,
    describeKpiResendFailure,
} from './kpi-resend.error';
import { EventReportKpiResendUseCase } from './kpi-resend.use-case';

/**
 * Воркер «Дослать KPI» из админки: админка ставит джоб и читает состояние
 * из Redis, здесь — сборщик строк отчёта и Битрикс портала. По одному
 * джобу за раз: это ручная операция, а не поток.
 *
 * Идёт интерактивом с таймаутом отчёта: человек в админке ждёт итог, а
 * фоном запрос стоял бы в ограничителе Битрикса за кронами.
 */
@Injectable()
@Processor(QueueNames.EVENT_SALES_REPORT_KPI_RESEND)
export class EventReportKpiResendProcessor {
    private readonly logger = new Logger(EventReportKpiResendProcessor.name);

    constructor(
        private readonly journal: EventReportJournalStore,
        private readonly states: KpiResendStore,
        private readonly useCase: EventReportKpiResendUseCase,
    ) {}

    @Process({ name: JobNames.EVENT_SALES_REPORT_KPI_RESEND, concurrency: 1 })
    @CallSource(
        `queue:${JobNames.EVENT_SALES_REPORT_KPI_RESEND}`,
        'Очередь: дослать KPI отчёта «Звонков» (админка)',
    )
    async handle(job: Job<KpiResendJobData>): Promise<void> {
        const { domain, operationId, mode } = job.data;
        annotateCallContext({ domain });
        this.logger.log(
            `дослать KPI ${operationId} (${domain}): ${mode}, ` +
                `запросил ${job.data.requestedBy ?? '—'}`,
        );
        await this.save(job.data, KPI_RESEND_STATUS.running);
        try {
            const entry = await this.journal.read(domain, operationId);
            if (!entry) {
                throw new KpiResendError(
                    KPI_RESEND_MESSAGE.notFound,
                    `журнал: записи ${operationId} (${domain}) нет`,
                );
            }
            const result = await runAsInteractive(
                `queue:${QueueNames.EVENT_SALES_REPORT_KPI_RESEND}`,
                () => this.useCase.run(entry, mode),
                { requestTimeoutMs: EVENT_FLOW_BITRIX_TIMEOUT_MS },
            );
            this.logger.log(
                `дослать KPI ${operationId} (${domain}): ${mode} — строк ` +
                    `${result.rows.length}, к записи/записано ${result.toWrite}, ` +
                    `уже есть ${result.existing}`,
            );
            await this.save(job.data, KPI_RESEND_STATUS.done, { result });
        } catch (error) {
            const failure = describeKpiResendFailure(error);
            this.logger.error(
                `дослать KPI ${operationId} (${domain}): ${mode} не выполнен — ${failure.detail}`,
            );
            await this.save(job.data, KPI_RESEND_STATUS.failed, {
                error: failure.screen,
                errorDetail: failure.detail,
            });
        }
    }

    private async save(
        data: KpiResendJobData,
        status: KpiResendStatus,
        extra: {
            result?: KpiResendResult;
            error?: string;
            errorDetail?: string;
        } = {},
    ): Promise<void> {
        const state: KpiResendState = {
            domain: data.domain,
            operationId: data.operationId,
            mode: data.mode,
            status,
            requestedBy: data.requestedBy,
            updatedAt: new Date().toISOString(),
            error: extra.error ?? null,
            errorDetail: extra.errorDetail ?? null,
            result: extra.result ?? null,
        };
        try {
            await this.states.write(state);
        } catch (error) {
            this.logger.warn(
                `дослать KPI ${data.operationId}: состояние «${status}» не записано — ${String(error)}`,
            );
        }
    }
}
