import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CronOncePerCluster } from '@lib/core/schedule';
import { dueLocalClock, hourlyTickCron } from '@lib/sales-ai-analytics';
import { PortalWorkingHoursService } from '@lib/portal-working-hours';
import { QueueDispatcherService } from '@/modules/queue';
import {
    KPI_SHEET_JOB_KIND,
    KPI_SHEET_JOB_NAME,
    KPI_SHEET_JOB_OPTIONS,
    KPI_SHEET_LOG_TAG,
    KPI_SHEET_QUEUE,
    KPI_SHEET_WRITE_REASON,
    kpiSheetWriteJobId,
    KpiSheetSettingsReader,
    type KpiSheetPortalSettings,
    type KpiSheetWriteJob,
} from '@lib/kpi-sheet';
import {
    portalHourOf,
    portalTimeZone,
} from '../../day-store/lib/day-store-clock.util';
import {
    KPI_SHEET_HOURLY_CRON_NAME,
    KPI_SHEET_NIGHTLY_SLOT,
} from '../constants/kpi-sheet-app.const';
import { kpiSheetNightlyRange } from '../lib/kpi-sheet-days.util';
import { KPI_WORK } from '../../shared/constants/kpi-work.const';
import { KpiCallSource } from '../../shared/lib/kpi-call-source.decorator';

/** Ежечасный тик на минуте ночного слота (:30). */
export const KPI_SHEET_HOURLY_CRON = hourlyTickCron(KPI_SHEET_NIGHTLY_SLOT);

/**
 * Расписание записи в Google-таблицы по МЕСТНОМУ часу портала (образец —
 * ночная задача хранилища): тик ежечасный, только порталы с включённой
 * записью и заданной таблицей, по очереди. В 04:30 (после ночной перечитки
 * хранилища в 02:30) — ночная запись дней от «сегодня минус N» по вчера;
 * в остальные часы при `report_sheet_today_hourly` — сегодняшняя строка,
 * если сейчас рабочее время портала (график из календаря Битрикса, кэш на
 * час). Тик только ставит джобы; jobId — по местной дате (и часу), повтор
 * тика дубля не даёт. Ошибка портала обход не прерывает.
 */
@Injectable()
export class KpiSheetScheduler {
    private readonly logger = new Logger(KpiSheetScheduler.name);

    constructor(
        private readonly settings: KpiSheetSettingsReader,
        private readonly workingHours: PortalWorkingHoursService,
        private readonly dispatcher: QueueDispatcherService,
    ) {}

    @CronOncePerCluster(KPI_SHEET_HOURLY_CRON_NAME)
    @Cron(KPI_SHEET_HOURLY_CRON, { name: KPI_SHEET_HOURLY_CRON_NAME })
    @KpiCallSource(KPI_WORK.kpiSheetHourly)
    async tick(): Promise<void> {
        await this.dispatchAll();
    }

    /** Ставит джобы порталам; возвращает jobId поставленных. */
    async dispatchAll(now: Date = new Date()): Promise<string[]> {
        const jobIds: string[] = [];
        for (const portal of await this.settings.listActive()) {
            try {
                const job = await this.jobOf(portal, now);
                if (!job) continue;
                const jobId = kpiSheetWriteJobId(job);
                await this.dispatcher.dispatch<KpiSheetWriteJob>(
                    KPI_SHEET_QUEUE,
                    KPI_SHEET_JOB_NAME,
                    job,
                    jobId,
                    KPI_SHEET_JOB_OPTIONS,
                );
                jobIds.push(jobId);
            } catch (error) {
                this.logger.error(
                    `${KPI_SHEET_LOG_TAG} ${portal.domain}: запись не поставлена — ${(error as Error).message}`,
                    { telegram: true, domain: portal.domain },
                );
            }
        }
        if (jobIds.length) {
            this.logger.log(
                `${KPI_SHEET_LOG_TAG} поставлено: ${jobIds.join(', ')}`,
            );
        }
        return jobIds;
    }

    /** Ночная запись в слот, иначе сегодняшняя строка в рабочее время. */
    private async jobOf(
        portal: KpiSheetPortalSettings,
        now: Date,
    ): Promise<KpiSheetWriteJob | null> {
        const { domain, settings } = portal;
        const clock = dueLocalClock(
            now,
            portalTimeZone(domain),
            KPI_SHEET_NIGHTLY_SLOT,
        );
        if (clock) {
            return {
                kind: KPI_SHEET_JOB_KIND.write,
                domain,
                reason: KPI_SHEET_WRITE_REASON.nightly,
                ...kpiSheetNightlyRange(clock.date, settings.backfillDays),
                stamp: clock.date,
            };
        }
        if (
            !settings.todayHourly ||
            !(await this.workingHours.isWorkingTime(domain, now))
        ) {
            return null;
        }
        const { day, hour } = portalHourOf(domain, now);
        return {
            kind: KPI_SHEET_JOB_KIND.write,
            domain,
            reason: KPI_SHEET_WRITE_REASON.today,
            from: day,
            to: day,
            stamp: String(hour),
        };
    }
}
