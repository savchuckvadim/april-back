import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { QueueNames } from 'src/modules/queue/constants/queue-names.enum';
import { JobNames } from 'src/modules/queue/constants/job-names.enum';
import {
    annotateCallContext,
    runAsAwaitedCallSource,
    runAsCallSource,
} from '@lib/core/call-context';
import { PBXService } from '@/modules/pbx';
import {
    ReportRecountGuard,
    ReportRecountMarkService,
    ReportResultCacheService,
    ReportWaitersNotifier,
    reportWaitKeyOf,
} from '../../report';
import { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import {
    KPI_DIGEST_CACHE_APP,
    KPI_DIGEST_CALL_OPERATION,
    KPI_DIGEST_CALL_SOURCES,
    KPI_DIGEST_RESULT_ERROR_TTL_SECONDS,
    KPI_DIGEST_WS_EVENTS,
} from '../constants/digest.const';
import { KPI_DIGEST_PARTIAL_STATUS } from '../constants/digest-progressive.const';
import type { KpiDigestJob } from '../dto/digest.job.dto';
import { DayStoreReportSource } from '../../day-store/report-source/day-store-report.source';
import { assertIsoDate } from '../lib/digest-period.util';
import { DigestSupersededError } from '../lib/digest-superseded.error';
import { digestRunOf, formatDigestRun } from '../lib/digest-timings.util';
import { DigestBuildLockService } from '../services/digest-build-lock.service';
import { digestCopyMaxAgeMs } from '../lib/digest-freshness.util';
import { markDigestRecount } from '../lib/digest-recount-stamp.util';
import { isDigestRefreshHealthy } from '../lib/digest-refresh-state.util';
import { DigestRefreshSettingsReader } from '../services/digest-refresh-settings.reader';
import { DigestTasksSettingsReader } from '../services/digest-tasks-settings.reader';
import { DigestUseCase } from '../use-cases/digest.use-case';
import { KpiTaskStoreSource } from '../../task-store/source';
import {
    KPI_JOB,
    KPI_SOURCE,
    type KpiJobRun,
    type KpiSource,
    trackKpiJob,
} from '../../shared/metrics';
import { observeDigestTimings } from '../lib/digest-metrics.util';

/**
 * Воркер дневного дайджеста (очередь SALES_KPI_REPORT, паттерн —
 * SalesKpiReportQueueProcessor). Весь compute здесь: bitrix per-job через
 * pbx.init(domain), результат пишется в кэш use-case'ом (write-through) и
 * уходит по WS всем сокетам, ждущим ключ результата (`ReportWaitersNotifier`).
 *
 * «Пересчитать» — как у отчёта (`ReportRecountGuard`, защита всегда):
 * задача пересчёта продлевает и снимает свою отметку; обычная задача, по
 * чьему ключу идёт пересчёт (или нажатие было позже её начала), не пишет
 * части и конверт (кэши под защитой) и останавливается на ближайшей
 * проверке между этапами — без «готово» и без error-конверта.
 *
 * Дайджест по частям (`progressive` в задаче): промежуточные ответы пишутся
 * конвертом `partial` (под той же защитой) и уходят WS
 * `kpi-report:digest:partial` всем ждущим сокетам ключа; `done` — только
 * итог.
 *
 * Ошибка: Bull ретраит (attempts/backoff из контроллера); на ФИНАЛЬНОЙ
 * попытке — error-конверт в кэш (короткий TTL: поллинг получает status
 * error вместо вечного queued) + WS `*:error`; исключение пробрасывается —
 * job честно failed.
 */
@Processor(QueueNames.SALES_KPI_REPORT)
export class KpiDigestQueueProcessor {
    private readonly logger = new Logger(KpiDigestQueueProcessor.name);

    constructor(
        private readonly waiters: ReportWaitersNotifier,
        private readonly pbx: PBXService,
        private readonly resultCache: ReportResultCacheService,
        private readonly partitionCache: DigestPartitionCacheService,
        private readonly tasksSettings: DigestTasksSettingsReader,
        private readonly dayStore: DayStoreReportSource,
        private readonly buildLocks: DigestBuildLockService,
        private readonly recounts: ReportRecountMarkService,
        private readonly refreshSettings: DigestRefreshSettingsReader,
        private readonly taskStore: KpiTaskStoreSource,
    ) {}

    /**
     * Точка входа: задачу открыл человек — работа помечена «ждёт человек»
     * (без пауз вдали от лимита времени Битрикса); автообновление
     * (`autoRefresh`) — обычный фон с паузами.
     */
    @Process(JobNames.SALES_DIGEST_GENERATE)
    handleDigest(job: Job<KpiDigestJob>): Promise<void> {
        const auto = job.data.autoRefresh === true;
        const { run, source, kind } = auto
            ? {
                  run: runAsCallSource,
                  source: KPI_DIGEST_CALL_SOURCES.autoRefresh,
                  kind: KPI_JOB.digestAuto,
              }
            : {
                  run: runAsAwaitedCallSource,
                  source: KPI_DIGEST_CALL_SOURCES.person,
                  kind: KPI_JOB.digest,
              };
        return run(source, KPI_DIGEST_CALL_OPERATION, () => {
            annotateCallContext({ domain: job.data.domain });
            return trackKpiJob(kind, job, metrics =>
                this.generateDigest(job, metrics),
            );
        });
    }

    private async generateDigest(
        job: Job<KpiDigestJob>,
        metrics: KpiJobRun,
    ): Promise<void> {
        const { domain, filters, socketId, requestKey, forceRefresh } =
            job.data;
        const attempt = job.attemptsMade + 1;
        this.logger.log(
            `SALES_DIGEST_GENERATE: ${domain} ${filters.date}; ` +
                formatDigestRun(
                    digestRunOf(
                        filters.departament,
                        forceRefresh === true,
                        attempt,
                    ),
                ),
        );
        const recount = this.recountOf(job);
        const at = reportWaitKeyOf(job, KPI_DIGEST_CACHE_APP);
        try {
            await recount.start();
            // «Пересчитать»: отметка по порталу и дню — фон, начавший проход
            // раньше, не перезапишет части пересчёта.
            if (forceRefresh === true) {
                await markDigestRecount(
                    this.partitionCache,
                    domain,
                    assertIsoDate(filters.date),
                );
            }
            // Готовая копия: сегодняшние части живут до конца дня только пока
            // фон портала реально жив (удачное обновление не старше трёх
            // интервалов); вне рабочего окна, при сбоях и после выключения
            // части свежеют коротким буфером, а не застывают.
            const interval =
                await this.refreshSettings.intervalOfDomain(domain);
            const keepToday = await isDigestRefreshHealthy(
                this.partitionCache,
                domain,
                interval,
            );
            const useCase = new DigestUseCase();
            await useCase.init(
                domain,
                this.pbx,
                recount.guardsRegular
                    ? this.partitionCache.guarded(() => recount.supersedes())
                    : this.partitionCache,
                recount.cache(this.resultCache),
                this.tasksSettings,
                this.dayStore,
                this.buildLocks,
                this.taskStore,
            );
            let source: KpiSource = KPI_SOURCE.cache;
            const data = await useCase.generate(filters, {
                forceRefresh,
                attempt,
                keepToday,
                copyMaxAgeMs: keepToday
                    ? digestCopyMaxAgeMs(interval)
                    : undefined,
                checkpoint: async () => {
                    if (await recount.superseded()) {
                        throw new DigestSupersededError(domain, filters.date);
                    }
                },
                progressive: job.data.progressive === true,
                presentations: job.data.presentations,
                // Конверт `partial` уже записан (у обычной задачи — под
                // защитой «Пересчитать»); промежуточный ответ устаревшей
                // задачи клиенту не уходит.
                onPartial: async report => {
                    if (await recount.supersedes()) return;
                    await this.waiters.progress(at, socketId, {
                        event: KPI_DIGEST_WS_EVENTS.PARTIAL,
                        data: {
                            requestKey,
                            status: KPI_DIGEST_PARTIAL_STATUS,
                            data: report,
                        },
                    });
                    metrics.firstNumbers();
                },
                // Автообновление человек не ждёт — в замер частей не идёт.
                onTimings: job.data.autoRefresh
                    ? undefined
                    : timings => {
                          source = observeDigestTimings(timings);
                      },
            });
            if (await recount.superseded()) return;
            await recount.finish();
            await this.waiters.finish(at, socketId, {
                event: KPI_DIGEST_WS_EVENTS.DONE,
                data: { requestKey, data },
            });
            metrics.done(source);
        } catch (error) {
            // Остановлена «Пересчитать»: не сбой — без ретрая и error-конверта.
            if (error instanceof DigestSupersededError) return;
            // Обычная задача упала, но её результат уже не итоговый (идёт
            // пересчёт): ретрай читал бы Битрикс зря, error-конверт лёг бы
            // поверх пересчёта.
            if (await recount.supersedes()) return;
            await this.handleFailure(job, recount, error);
            throw error;
        }
    }

    /** «Пересчитать» для этой задачи: у дайджеста защита всегда. */
    private recountOf(job: Job<KpiDigestJob>): ReportRecountGuard {
        return new ReportRecountGuard(
            this.recounts,
            this.logger,
            job,
            KPI_DIGEST_CACHE_APP,
            true,
        );
    }

    private async handleFailure(
        job: Job<KpiDigestJob>,
        recount: ReportRecountGuard,
        error: unknown,
    ): Promise<void> {
        const { domain, socketId, requestKey, resultKey } = job.data;
        const message = error instanceof Error ? error.message : String(error);
        const attempts = job.opts.attempts ?? 1;
        const isFinalAttempt = job.attemptsMade + 1 >= attempts;
        this.logger.error(
            `[${domain}] ${KPI_DIGEST_WS_EVENTS.ERROR} (попытка ` +
                `${job.attemptsMade + 1}/${attempts}): ${message}`,
        );
        if (!isFinalAttempt) return;
        if (await recount.superseded()) return;
        await recount.finish();

        await this.resultCache.setError(
            KPI_DIGEST_CACHE_APP,
            domain,
            resultKey,
            message,
            KPI_DIGEST_RESULT_ERROR_TTL_SECONDS,
        );
        await this.waiters.finish(
            reportWaitKeyOf(job, KPI_DIGEST_CACHE_APP),
            socketId,
            {
                event: KPI_DIGEST_WS_EVENTS.ERROR,
                data: { requestKey, message },
            },
        );
    }
}
