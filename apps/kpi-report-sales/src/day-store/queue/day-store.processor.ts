import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { QueueDispatcherService, QueueNames } from '@/modules/queue';
import {
    enumerateIsoDays,
    KPI_DAY_STORE_JOB_KIND,
    KPI_DAY_STORE_JOB_NAME,
    KPI_DAY_STORE_JOB_OPTIONS,
    KPI_DAY_STORE_QUEUE,
    KPI_DAY_STORE_RANGE_SOURCES,
    KPI_DAY_STORE_REREAD_JOB_OPTIONS,
    KPI_DAY_STORE_SYNC_REASON,
    KPI_DAY_SYNC_SOURCE,
    kpiDayStoreRangeJobId,
    type KpiDayStoreRangeJob,
    type KpiDayStoreSyncReason,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_LOCK_KIND,
    DAY_STORE_LOG_TAG,
    type DayStoreLockKind,
} from '../constants/day-store.const';
import type {
    DayStoreCheckJob,
    DayStoreQueueJob,
} from '../lib/day-store-check-job.type';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../lib/day-store-sync.types';
import { DAY_STORE_TOP_UP_TRIGGER, timedTopUp } from '../metrics';
import { DayStoreCallsSyncService } from '../calls/services/day-store-calls-sync.service';
import { DayStoreCheckService } from '../services/day-store-check.service';
import { DayStoreNightlyService } from '../services/day-store-nightly.service';
import { DayStoreRereadMarkService } from '../services/day-store-reread-mark.service';
import { DayStoreSyncService } from '../services/day-store-sync.service';
import { DayStoreTopUpService } from '../services/day-store-top-up.service';
import { KPI_WORK } from '../../shared/constants/kpi-work.const';
import { KpiCallSource } from '../../shared/lib/kpi-call-source.decorator';

/** Вид работы в значении замка записи по причине загрузки диапазона. */
const RANGE_LOCK_KIND: Record<KpiDayStoreSyncReason, DayStoreLockKind> = {
    [KPI_DAY_STORE_SYNC_REASON.backfill]: DAY_STORE_LOCK_KIND.backfill,
    [KPI_DAY_STORE_SYNC_REASON.resync]: DAY_STORE_LOCK_KIND.resync,
    [KPI_DAY_STORE_SYNC_REASON.report]: DAY_STORE_LOCK_KIND.report,
};

/** Исходы, которые считаются сбоем (в итог и тревогу). */
const FAILED_OUTCOMES: ReadonlySet<string> = new Set([
    DAY_STORE_SYNC_OUTCOME.error,
    DAY_STORE_SYNC_OUTCOME.locked,
]);

/** Сводка загрузки диапазона для журнала: ошибка и занятый замок — сбои. */
export function summarizeDayResults(results: readonly DayStoreDayResult[]): {
    text: string;
    failed: string[];
} {
    const counts = new Map<string, number>();
    for (const result of results) {
        counts.set(result.outcome, (counts.get(result.outcome) ?? 0) + 1);
    }
    const rows = results.reduce((sum, result) => sum + result.rows, 0);
    const failed = results
        .filter(result => FAILED_OUTCOMES.has(result.outcome))
        .map(
            result =>
                `${result.day}: ${result.outcome}${result.message ? ` — ${result.message}` : ''}`,
        );
    const parts = [...counts.entries()].map(
        ([outcome, count]) => `${outcome} ${count}`,
    );
    return {
        text: `дней ${results.length} (${parts.join(', ')}), строк ${rows}`,
        failed,
    };
}

/**
 * Воркер очереди хранилища (`QueueNames.KPI_DAY_STORE`, только
 * kpi-report-sales): ОДИН обработчик на все задачи — одна задача за раз на
 * инстанс. Виды: загрузка диапазона (месяц; следующий месяц цепочки ставит
 * сам, после этого), ночная задача портала, сверка отчёта. Ошибка дня
 * пишется в его состояние и диапазон не останавливает.
 */
@Processor(QueueNames.KPI_DAY_STORE)
export class DayStoreQueueProcessor {
    private readonly logger = new Logger(DayStoreQueueProcessor.name);

    constructor(
        private readonly sync: DayStoreSyncService,
        private readonly callsSync: DayStoreCallsSyncService,
        private readonly nightly: DayStoreNightlyService,
        private readonly checks: DayStoreCheckService,
        private readonly topUps: DayStoreTopUpService,
        private readonly dispatcher: QueueDispatcherService,
        private readonly rereadMarks: DayStoreRereadMarkService,
    ) {}

    @Process(KPI_DAY_STORE_JOB_NAME)
    @KpiCallSource(KPI_WORK.dayStore)
    async handle(job: Job<DayStoreQueueJob>): Promise<void> {
        const data = job.data;
        switch (data.kind) {
            case KPI_DAY_STORE_JOB_KIND.range:
                await this.runRange(data);
                return;
            case KPI_DAY_STORE_JOB_KIND.nightly:
                await this.nightly.run(data.domain, data.today);
                return;
            case KPI_DAY_STORE_JOB_KIND.check:
                await this.runCheck(data);
                return;
        }
    }

    /**
     * Сверка из отчёта пользователя: сначала дочитка (курсор и троттлинг
     * те же), потом сравнение; итог — только в журнал (checkResult дня
     * пишет лишь ночная самопроверка).
     */
    async runCheck(data: DayStoreCheckJob): Promise<void> {
        try {
            await timedTopUp(data.domain, DAY_STORE_TOP_UP_TRIGGER.check, () =>
                this.topUps.topUp(data.domain),
            );
        } catch (error) {
            this.logger.warn(
                `${DAY_STORE_LOG_TAG} ${data.domain}: дочитка перед сверкой упала — ${(error as Error).message}`,
            );
        }
        await this.checks.check(data, new Date(), { writeCheckResult: false });
    }

    /**
     * Месяц цепочки: записи, затем телефония — дни по очереди от свежего к
     * старому, затем — следующий (более старый) месяц в очередь, и при
     * ошибке месяца тоже: она уходит в итог и тревогу.
     */
    async runRange(data: KpiDayStoreRangeJob): Promise<void> {
        const { domain, from, to, reason } = data;
        const head = `${DAY_STORE_LOG_TAG} ${domain} ${reason} ${from}…${to}`;
        try {
            await this.rereadMark(data, head, 'renew');
            // Внутри месяца — тоже от свежего дня к старому.
            const days = enumerateIsoDays(from, to).reverse();
            this.logger.log(
                `${head}: дней ${days.length}` +
                    (data.chain.length
                        ? `, впереди месяцев ${data.chain.length}`
                        : ''),
            );
            const options = {
                skipClosed: reason === KPI_DAY_STORE_SYNC_REASON.backfill,
                force: data.force === true,
                // Фоновая загрузка: лимит Битрикса — ждать сброса окна.
                waitForLimit: true,
                lockKind: RANGE_LOCK_KIND[reason],
            };
            const sources = data.sources ?? KPI_DAY_STORE_RANGE_SOURCES;
            if (sources.includes(KPI_DAY_SYNC_SOURCE.events)) {
                const events = await this.sync.syncDays(domain, days, options);
                this.report(domain, `${head} записи`, events);
            }
            if (sources.includes(KPI_DAY_SYNC_SOURCE.calls)) {
                const calls = await this.callsSync.syncDays(
                    domain,
                    days,
                    options,
                );
                this.report(domain, `${head} звонки`, calls);
            }
        } catch (error) {
            this.logger.error(
                `${head}: месяц упал — ${(error as Error).message}`,
                {
                    telegram: true,
                    domain,
                },
            );
        } finally {
            const queued = await this.dispatchNext(data).then(
                () => true,
                (error: Error) => {
                    this.logger.error(
                        `${head}: следующий месяц цепочки не поставлен — ${error.message}`,
                        { telegram: true, domain },
                    );
                    return false;
                },
            );
            if (!queued || !data.chain.length) {
                await this.rereadMark(data, head, 'release');
            }
        }
    }

    /**
     * Отметка «идёт перечитка» цепочки «Пересчитать» (только своя — по
     * метке цепочки): каждый месяц продлевает, конец (или обрыв) — снимает.
     */
    private async rereadMark(
        data: KpiDayStoreRangeJob,
        head: string,
        action: 'renew' | 'release',
    ): Promise<void> {
        const source = data.sources?.[0];
        if (!data.period || !source) return;
        const at = { domain: data.domain, period: data.period, source };
        await this.rereadMarks[action](at, data.stamp).catch((error: Error) =>
            this.logger.warn(
                `${head}: отметка «идёт перечитка» — ${action} не удался: ${error.message}`,
            ),
        );
    }

    /** Итог загрузки дней в журнал; сбои — ошибкой с тревогой. */
    private report(
        domain: string,
        head: string,
        results: readonly DayStoreDayResult[],
    ): void {
        const { text, failed } = summarizeDayResults(results);
        if (failed.length) {
            this.logger.error(`${head}: ${text}; сбои: ${failed.join('; ')}`, {
                telegram: true,
                domain,
            });
        } else {
            this.logger.log(`${head}: ${text}`);
        }
    }

    /** Следующий месяц цепочки — после этого (одна джоба за раз). */
    private async dispatchNext(data: KpiDayStoreRangeJob): Promise<void> {
        const [next, ...rest] = data.chain;
        if (!next) return;
        const job: KpiDayStoreRangeJob = { ...data, ...next, chain: rest };
        await this.dispatcher.dispatch<KpiDayStoreRangeJob>(
            KPI_DAY_STORE_QUEUE,
            KPI_DAY_STORE_JOB_NAME,
            job,
            kpiDayStoreRangeJobId(job),
            // «Пересчитать» — месяцы удаляются сразу (их много, не копить).
            data.reason === KPI_DAY_STORE_SYNC_REASON.report
                ? KPI_DAY_STORE_REREAD_JOB_OPTIONS
                : KPI_DAY_STORE_JOB_OPTIONS,
        );
    }
}
