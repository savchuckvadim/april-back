import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CronOncePerCluster } from '@lib/core/schedule';
import { dueLocalClock, hourlyTickCron } from '@lib/sales-ai-analytics';
import { resolveTimezoneByDomain } from '@lib/shared/lib/date';
import { QueueDispatcherService } from '@/modules/queue';
import {
    KPI_DAY_STORE_JOB_KIND,
    KPI_DAY_STORE_JOB_NAME,
    KPI_DAY_STORE_JOB_OPTIONS,
    KPI_DAY_STORE_QUEUE,
    kpiDayStoreNightlyJobId,
    type KpiDayStoreNightlyJob,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_LOG_TAG,
    DAY_STORE_NIGHTLY_SLOT,
} from '../constants/day-store.const';
import { DayStoreModeReader } from '../services/day-store-mode.reader';
import { KPI_WORK } from '../../shared/constants/kpi-work.const';
import { KpiCallSource } from '../../shared/lib/kpi-call-source.decorator';

/** Ежечасный тик на минуте слота; местный час проверяется по порталу. */
export const DAY_STORE_NIGHTLY_CRON = hourlyTickCron(DAY_STORE_NIGHTLY_SLOT);

/** Имя ночного крона хранилища: по нему крон выполняется один раз на кластер. */
export const DAY_STORE_NIGHTLY_CRON_NAME = 'kpi-day-store-nightly';

/**
 * Ночная перечитка хранилища по МЕСТНОМУ часу портала (образец —
 * планировщик конвейера AI-аналитики): контейнер в UTC, тик ежечасный, и
 * порталу с режимом не off в его 02:30 ставится ОДНА ночная задача
 * (дочитка, перечитка трёх прошлых дней, догон пропусков, самопроверка).
 * Тик только ставит джобу, работа — в воркере очереди хранилища
 * KPI_DAY_STORE. jobId — по дате портала: повторный тик дубля не даёт.
 * Ошибка портала не прерывает обход.
 */
@Injectable()
export class DayStoreNightlyScheduler {
    private readonly logger = new Logger(DayStoreNightlyScheduler.name);

    constructor(
        private readonly modes: DayStoreModeReader,
        private readonly dispatcher: QueueDispatcherService,
    ) {}

    @CronOncePerCluster(DAY_STORE_NIGHTLY_CRON_NAME)
    @Cron(DAY_STORE_NIGHTLY_CRON, { name: DAY_STORE_NIGHTLY_CRON_NAME })
    @KpiCallSource(KPI_WORK.dayStoreNightly)
    async tick(): Promise<void> {
        await this.dispatchAll();
    }

    /** Ставит джобы порталам, у которых наступил местный час; возвращает jobId. */
    async dispatchAll(now: Date = new Date()): Promise<string[]> {
        const domains = await this.modes.enabledDomains();
        const jobIds: string[] = [];
        for (const domain of domains) {
            const jobId = await this.dispatchDomain(domain, now);
            if (jobId) jobIds.push(jobId);
        }
        return jobIds;
    }

    private async dispatchDomain(
        domain: string,
        now: Date,
    ): Promise<string | null> {
        const timeZone = resolveTimezoneByDomain(domain);
        const clock = dueLocalClock(now, timeZone, DAY_STORE_NIGHTLY_SLOT);
        if (!clock) return null;
        try {
            const job: KpiDayStoreNightlyJob = {
                kind: KPI_DAY_STORE_JOB_KIND.nightly,
                domain,
                today: clock.date,
            };
            const jobId = kpiDayStoreNightlyJobId(job);
            await this.dispatcher.dispatch<KpiDayStoreNightlyJob>(
                KPI_DAY_STORE_QUEUE,
                KPI_DAY_STORE_JOB_NAME,
                job,
                jobId,
                KPI_DAY_STORE_JOB_OPTIONS,
            );
            this.logger.log(
                `${DAY_STORE_LOG_TAG} ночная задача ${domain}: местно ${clock.time} ${timeZone} → ${jobId}`,
            );
            return jobId;
        } catch (error) {
            this.logger.error(
                `${DAY_STORE_LOG_TAG} ночная задача ${domain}: джоба не поставлена — ${(error as Error).message}`,
                { telegram: true, domain },
            );
            return null;
        }
    }
}
