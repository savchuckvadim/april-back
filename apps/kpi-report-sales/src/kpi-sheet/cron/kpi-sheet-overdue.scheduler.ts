import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CronOncePerCluster } from '@lib/core/schedule';
import {
    dueLocalClock,
    hourlyTickCron,
    type AiLocalSlot,
} from '@lib/sales-ai-analytics';
import { QueueDispatcherService } from '@/modules/queue';
import {
    KPI_DAY_VALUE_CODE,
    KpiDayStorePortalResolver,
    KpiDayValueRepository,
    shiftIsoDay,
} from '@lib/kpi-day-store';
import {
    KPI_SHEET_JOB_KIND,
    KPI_SHEET_JOB_NAME,
    KPI_SHEET_LOG_TAG,
    KPI_SHEET_OVERDUE_JOB_OPTIONS,
    KPI_SHEET_QUEUE,
    kpiSheetOverdueJobId,
    KpiSheetSettingsReader,
    type KpiSheetOverdueSnapshotJob,
} from '@lib/kpi-sheet';
import { portalTimeZone } from '../../day-store/lib/day-store-clock.util';
import {
    KPI_SHEET_OVERDUE_CATCH_UP_SLOTS,
    KPI_SHEET_OVERDUE_CRON_NAME,
    KPI_SHEET_OVERDUE_SLOT,
} from '../constants/kpi-sheet-app.const';
import { KPI_WORK } from '../../shared/constants/kpi-work.const';
import { KpiCallSource } from '../../shared/lib/kpi-call-source.decorator';

/** Ежечасный тик на минуте слота снимка (:50). */
export const KPI_SHEET_OVERDUE_CRON = hourlyTickCron(KPI_SHEET_OVERDUE_SLOT);

/** Что ставить порталу на этом тике. */
interface OverdueTickJob {
    job: KpiSheetOverdueSnapshotJob;
    jobId: string;
}

/**
 * Снимок «Просрочено на конец дня» по МЕСТНОМУ часу портала, только
 * порталам с включённой записью: в 23:50 — за местный сегодняшний день; в
 * 00:50 и 01:50 — догоняющий за вчера, если снимка за вчера нет (тик
 * пропущен при выкладке, все попытки упали), ревью 21.12 schedule#0. Тик
 * только ставит джобу (jobId — по дню и часу: повтор тика дубля не даёт);
 * считает воркер очереди kpi-google-sheet (3 попытки).
 */
@Injectable()
export class KpiSheetOverdueScheduler {
    private readonly logger = new Logger(KpiSheetOverdueScheduler.name);

    constructor(
        private readonly settings: KpiSheetSettingsReader,
        private readonly dispatcher: QueueDispatcherService,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly values: KpiDayValueRepository,
    ) {}

    @CronOncePerCluster(KPI_SHEET_OVERDUE_CRON_NAME)
    @Cron(KPI_SHEET_OVERDUE_CRON, { name: KPI_SHEET_OVERDUE_CRON_NAME })
    @KpiCallSource(KPI_WORK.kpiSheetOverdue)
    async tick(): Promise<void> {
        await this.dispatchAll();
    }

    async dispatchAll(now: Date = new Date()): Promise<string[]> {
        const jobIds: string[] = [];
        for (const { domain } of await this.settings.listActive()) {
            try {
                const planned = await this.jobOf(domain, now);
                if (!planned) continue;
                await this.dispatcher.dispatch<KpiSheetOverdueSnapshotJob>(
                    KPI_SHEET_QUEUE,
                    KPI_SHEET_JOB_NAME,
                    planned.job,
                    planned.jobId,
                    KPI_SHEET_OVERDUE_JOB_OPTIONS,
                );
                jobIds.push(planned.jobId);
            } catch (error) {
                this.logger.error(
                    `${KPI_SHEET_LOG_TAG} ${domain}: снимок просрочек не поставлен — ${(error as Error).message}`,
                    { telegram: true, domain },
                );
            }
        }
        return jobIds;
    }

    /** 23:50 — сегодня; 00:50 и 01:50 — вчера, если снимка нет. */
    private async jobOf(
        domain: string,
        now: Date,
    ): Promise<OverdueTickJob | null> {
        const timeZone = portalTimeZone(domain);
        const clock = dueLocalClock(now, timeZone, KPI_SHEET_OVERDUE_SLOT);
        if (clock) {
            const job: KpiSheetOverdueSnapshotJob = {
                kind: KPI_SHEET_JOB_KIND.overdueSnapshot,
                domain,
                day: clock.date,
            };
            return { job, jobId: kpiSheetOverdueJobId(job) };
        }
        const late = KPI_SHEET_OVERDUE_CATCH_UP_SLOTS.map((slot: AiLocalSlot) =>
            dueLocalClock(now, timeZone, slot),
        ).find(found => found !== null);
        if (!late) return null;
        const day = shiftIsoDay(late.date, -1);
        const portalId = await this.portals.requirePortalId(domain);
        if (
            await this.values.hasDay(
                portalId,
                day,
                KPI_DAY_VALUE_CODE.tasksOpenOverdueEod,
            )
        ) {
            return null;
        }
        const job: KpiSheetOverdueSnapshotJob = {
            kind: KPI_SHEET_JOB_KIND.overdueSnapshot,
            domain,
            day,
            catchUp: true,
        };
        this.logger.warn(
            `${KPI_SHEET_LOG_TAG} ${domain}: снимка просрочек за ${day} нет — догоняющий в ${late.time}`,
        );
        return { job, jobId: kpiSheetOverdueJobId(job, late.hour) };
    }
}
