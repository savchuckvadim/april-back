import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CronOncePerCluster } from '@lib/core/schedule';
import { dueLocalClock, hourlyTickCron } from '@lib/sales-ai-analytics';
import { QueueDispatcherService } from '@/modules/queue';
import {
    KPI_SHEET_JOB_KIND,
    KPI_SHEET_JOB_NAME,
    KPI_SHEET_JOB_OPTIONS,
    KPI_SHEET_LOG_TAG,
    KPI_SHEET_QUEUE,
    kpiSheetOverdueJobId,
    KpiSheetSettingsReader,
    type KpiSheetOverdueSnapshotJob,
} from '@lib/kpi-sheet';
import { portalTimeZone } from '../../day-store/lib/day-store-clock.util';
import {
    KPI_SHEET_OVERDUE_CRON_NAME,
    KPI_SHEET_OVERDUE_SLOT,
} from '../constants/kpi-sheet-app.const';

/** Ежечасный тик на минуте слота снимка (:50). */
export const KPI_SHEET_OVERDUE_CRON = hourlyTickCron(KPI_SHEET_OVERDUE_SLOT);

/**
 * Снимок «Просрочено на конец дня» по МЕСТНОМУ часу портала: в 23:50 —
 * джоба снимка за местный сегодняшний день, только порталам с включённой
 * записью в таблицу. Тик только ставит джобу (jobId — по дню, повтор тика
 * дубля не даёт); считает воркер очереди kpi-google-sheet.
 */
@Injectable()
export class KpiSheetOverdueScheduler {
    private readonly logger = new Logger(KpiSheetOverdueScheduler.name);

    constructor(
        private readonly settings: KpiSheetSettingsReader,
        private readonly dispatcher: QueueDispatcherService,
    ) {}

    @CronOncePerCluster(KPI_SHEET_OVERDUE_CRON_NAME)
    @Cron(KPI_SHEET_OVERDUE_CRON, { name: KPI_SHEET_OVERDUE_CRON_NAME })
    async tick(): Promise<void> {
        await this.dispatchAll();
    }

    async dispatchAll(now: Date = new Date()): Promise<string[]> {
        const jobIds: string[] = [];
        for (const { domain } of await this.settings.listActive()) {
            const clock = dueLocalClock(
                now,
                portalTimeZone(domain),
                KPI_SHEET_OVERDUE_SLOT,
            );
            if (!clock) continue;
            const job: KpiSheetOverdueSnapshotJob = {
                kind: KPI_SHEET_JOB_KIND.overdueSnapshot,
                domain,
                day: clock.date,
            };
            const jobId = kpiSheetOverdueJobId(job);
            try {
                await this.dispatcher.dispatch<KpiSheetOverdueSnapshotJob>(
                    KPI_SHEET_QUEUE,
                    KPI_SHEET_JOB_NAME,
                    job,
                    jobId,
                    KPI_SHEET_JOB_OPTIONS,
                );
                jobIds.push(jobId);
            } catch (error) {
                this.logger.error(
                    `${KPI_SHEET_LOG_TAG} ${domain}: снимок просрочек не поставлен — ${(error as Error).message}`,
                    { telegram: true, domain },
                );
            }
        }
        return jobIds;
    }
}
