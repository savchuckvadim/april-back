import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { QueueNames } from 'src/modules/queue/constants/queue-names.enum';
import { JobNames } from 'src/modules/queue/constants/job-names.enum';
import {
    annotateCallContext,
    runAsAwaitedCallSource,
} from '@lib/core/call-context';
import { PBXService } from '@/modules/pbx';
import { ReportKpiUseCase } from '../use-cases/kpi-report.use-case';
import { CallingStatisticUseCase } from '../use-cases/kpi-calling-statistic.use-case';
import { ReportRecountMarkService } from '../cache/report-recount-mark.service';
import { ReportRecountGuard } from './report-recount.guard';
import { ReportResultCacheService } from '../cache/report-result-cache.service';
import { buildReportDonePayload } from '../cache/report-done-payload.util';
import { normalizeReportPeriod } from '../../shared/lib/date-util';
import {
    CALLING_STAT_CACHE_APP,
    KPI_REPORT_CACHE_APP,
    KPI_REPORT_CALL_OPERATIONS,
    KPI_REPORT_CALL_SOURCES,
    KPI_REPORT_WS_EVENTS,
    KPI_RESULT_ERROR_TTL_SECONDS,
} from '../constants/report-queue.const';
import { CallingStatisticJob, ReportKpiJob } from '../dto/report-kpi.job.dto';
import { resolveReportViewOptions } from '../lib/report-view-options';
import {
    DayStoreCheckDispatcher,
    type DayStoreReportForCheck,
} from '../../day-store/services/day-store-check-dispatcher.service';
import { DAY_STORE_GATE_WAIT } from '../../day-store/constants/day-store-gate.const';
import { DayStoreReportSource } from '../../day-store/report-source/day-store-report.source';
import { ReportPlansAttacher } from '../services/report-plans.attacher';
import { ReportWaitersNotifier } from '../services/report-waiters.notifier';
import type { ReportWaitKey } from '../services/report-waiters.store';
import type { KpiReportPartialListener } from '../types/kpi-report-partial.type';
import { KpiReportJobEvents } from './kpi-report-job.events';
import { KpiReportJobTimings } from './kpi-report-job.timings';
import { KpiTaskStoreSource } from '../../task-store/source';

/** Чей результат ждут сокеты: пространство кэша, портал, ключ результата. */
const waitKeyOf = (
    job: Job<ReportKpiJob | CallingStatisticJob>,
    app: string,
): ReportWaitKey => ({
    app,
    domain: job.data.domain,
    resultKey: job.data.resultKey,
});

/**
 * Воркер KPI-отчёта и статистики звонков (очередь SALES_KPI_REPORT,
 * паттерн — SalesFinanceQueueProcessor). Весь compute здесь: bitrix
 * per-job через pbx.init(domain), результат пишется в кэш use-case'ом
 * (write-through) и уходит по WS всем сокетам, ждущим ключ результата
 * (`ReportWaitersNotifier`: одинаковые запросы схлопнуты в одну задачу).
 *
 * Ошибка: Bull ретраит (attempts/backoff из диспетчера); на ФИНАЛЬНОЙ
 * попытке — error-конверт в кэш (короткий TTL: поллинг получает status
 * error вместо вечного queued) + WS `*:error`; исключение всегда
 * пробрасывается — job честно failed.
 *
 * Сверка с хранилищем показателей по дням (режим портала не off, период
 * целиком в закрытых днях) — после записи результата и WS ставится
 * отдельной джобой в очередь хранилища; сбой постановки отчёт не роняет.
 * Отчёт, посчитанный из хранилища (режим `on`), не сверяется — сравнивать
 * его не с чем.
 *
 * «Пересчитать» в режиме хранилища `on` (`ReportRecountGuard`): обычная
 * задача не пишет кэш, «готово» и error-конверт поверх пересчёта; задача
 * пересчёта продлевает и снимает свою отметку. Режим не `on` — как раньше.
 *
 * Планы по дням (флаг задачи `plansByDay`): в событие «готово» — готовые
 * планы периода (поле `plans`), в кэш результата они не пишутся.
 *
 * Отчёт по частям (`progressive` в задаче): промежуточные ответы пишутся
 * конвертом `partial` (use-case, под той же защитой «Пересчитать») и уходят
 * WS `kpi-report:partial` (тело как у done, с планами); `done` — только итог.
 * На итоге — строка журнала «первые цифры за N мс (…), итог за M мс»
 * (`KpiReportJobTimings`).
 */
@Processor(QueueNames.SALES_KPI_REPORT)
export class SalesKpiReportQueueProcessor {
    private readonly logger = new Logger(SalesKpiReportQueueProcessor.name);

    constructor(
        private readonly waiters: ReportWaitersNotifier,
        private readonly pbx: PBXService,
        private readonly resultCache: ReportResultCacheService,
        private readonly dayStoreChecks: DayStoreCheckDispatcher,
        private readonly dayStore: DayStoreReportSource,
        private readonly recounts: ReportRecountMarkService,
        private readonly plans: ReportPlansAttacher,
        private readonly taskStore: KpiTaskStoreSource,
    ) {}

    /** Отчёт запросил человек: работа помечена «ждёт человек». */
    @Process(JobNames.SALES_KPI_REPORT_GENERATE)
    handleReport(job: Job<ReportKpiJob>): Promise<void> {
        return runAsAwaitedCallSource(
            KPI_REPORT_CALL_SOURCES.report,
            KPI_REPORT_CALL_OPERATIONS.report,
            () => {
                annotateCallContext({ domain: job.data.domain });
                return this.generateReport(job);
            },
        );
    }

    private async generateReport(job: Job<ReportKpiJob>): Promise<void> {
        const { domain, filters, socketId } = job.data;
        this.logger.log(`SALES_KPI_REPORT_GENERATE: ${domain}`);
        const recount = this.recountOf(job, KPI_REPORT_CACHE_APP);
        const at = waitKeyOf(job, KPI_REPORT_CACHE_APP);
        try {
            // filters уже нормализованы контроллером (dateTo — ISO
            // включительно); повторная нормализация идемпотентна.
            const period = normalizeReportPeriod(
                filters.dateFrom,
                filters.dateTo,
            );
            const timings = new KpiReportJobTimings(domain, period);
            await recount.start();
            const useCase = new ReportKpiUseCase();
            // Флаги вида отчёта — из задачи: контроллер прочитал настройки
            // и заложил их в resultKey, воркер считает ровно тот же вариант.
            const view = resolveReportViewOptions(job.data);
            await useCase.init(
                domain,
                this.pbx,
                recount.cache(this.resultCache),
                view,
                this.dayStore,
                this.taskStore,
            );
            const events = new KpiReportJobEvents(job.data, period, this.plans);
            const onPartial: KpiReportPartialListener = async (
                partial,
                generatedAt,
            ) => {
                // Конверт `partial` уже записан (у обычной задачи — под
                // защитой «Пересчитать»); промежуточный ответ устаревшей
                // задачи никому не уходит.
                if (await recount.supersedes()) return;
                timings.partial(partial);
                await this.waiters.progress(
                    at,
                    socketId,
                    await events.partial(partial, generatedAt),
                );
            };
            const data = await useCase.generateKpiReport(filters, new Date(), {
                forceRefresh: job.data.forceRefresh === true,
                dayStore: job.data.dayStore === true,
                topUpWait: DAY_STORE_GATE_WAIT.long,
                ...(job.data.progressive === true ? { onPartial } : {}),
            });
            if (await recount.superseded()) return;
            await recount.finish();
            await this.waiters.finish(at, socketId, await events.done(data));
            this.logger.log(timings.line());
            // Результат уже записан и отправлен — сверка отдельной джобой
            // (отчёт из хранилища сверять не с чем).
            if (useCase.computedFromStore()) return;
            await this.enqueueDayStoreCheck(domain, () => ({
                domain,
                filters,
                report: data,
                view,
                truncated: useCase.truncatedCells(),
            }));
        } catch (error) {
            await this.handleFailure(
                job,
                KPI_REPORT_CACHE_APP,
                KPI_REPORT_WS_EVENTS.REPORT_ERROR,
                error,
            );
            throw error;
        }
    }

    /** Статистику звонков запросил человек: работа помечена «ждёт человек». */
    @Process(JobNames.SALES_CALLING_STATISTIC)
    handleCallingStatistic(job: Job<CallingStatisticJob>): Promise<void> {
        return runAsAwaitedCallSource(
            KPI_REPORT_CALL_SOURCES.calling,
            KPI_REPORT_CALL_OPERATIONS.calling,
            () => {
                annotateCallContext({ domain: job.data.domain });
                return this.generateCallingStatistic(job);
            },
        );
    }

    private async generateCallingStatistic(
        job: Job<CallingStatisticJob>,
    ): Promise<void> {
        const { domain, filters, socketId, requestKey } = job.data;
        this.logger.log(`SALES_CALLING_STATISTIC: ${domain}`);
        const recount = this.recountOf(job, CALLING_STAT_CACHE_APP);
        try {
            await recount.start();
            const { bitrix } = await this.pbx.init(domain);
            const data = await new CallingStatisticUseCase(
                bitrix.api,
                recount.cache(this.resultCache),
                this.dayStore,
            ).get(
                { domain, filters },
                {
                    forceRefresh: job.data.forceRefresh === true,
                    dayStore: job.data.dayStore === true,
                    topUpWait: DAY_STORE_GATE_WAIT.long,
                },
            );
            if (await recount.superseded()) return;
            await recount.finish();
            await this.waiters.finish(
                waitKeyOf(job, CALLING_STAT_CACHE_APP),
                socketId,
                {
                    event: KPI_REPORT_WS_EVENTS.CALLING_DONE,
                    data: buildReportDonePayload(
                        requestKey,
                        data,
                        normalizeReportPeriod(filters.dateFrom, filters.dateTo)
                            .toIsoInclusive,
                        new Date(),
                    ),
                },
            );
        } catch (error) {
            await this.handleFailure(
                job,
                CALLING_STAT_CACHE_APP,
                KPI_REPORT_WS_EVENTS.CALLING_ERROR,
                error,
            );
            throw error;
        }
    }

    /** Постановка сверки с хранилищем; сбой — только в журнал. */
    private async enqueueDayStoreCheck(
        domain: string,
        input: () => DayStoreReportForCheck,
    ): Promise<void> {
        try {
            await this.dayStoreChecks.enqueueFromReport(input());
        } catch (error) {
            this.logger.warn(
                `[${domain}] сверка с хранилищем не поставлена: ${(error as Error).message}`,
            );
        }
    }

    /** «Пересчитать» для этой задачи (только режим хранилища `on`). */
    private recountOf(
        job: Job<ReportKpiJob | CallingStatisticJob>,
        app: string,
    ): ReportRecountGuard {
        return new ReportRecountGuard(this.recounts, this.logger, job, app);
    }

    /** На финальной попытке — error-конверт в кэш + WS-событие; лог всегда. */
    private async handleFailure(
        job: Job<ReportKpiJob | CallingStatisticJob>,
        cacheApp: string,
        errorEvent: string,
        error: unknown,
    ): Promise<void> {
        const { domain, socketId, requestKey, resultKey } = job.data;
        const message = error instanceof Error ? error.message : String(error);
        const attempts = job.opts.attempts ?? 1;
        const isFinalAttempt = job.attemptsMade + 1 >= attempts;
        this.logger.error(
            `[${domain}] ${errorEvent} (попытка ${job.attemptsMade + 1}/` +
                `${attempts}): ${message}`,
        );
        if (!isFinalAttempt) return;
        const recount = this.recountOf(job, cacheApp);
        if (await recount.superseded()) return;
        await recount.finish();

        await this.resultCache.setError(
            cacheApp,
            domain,
            resultKey,
            message,
            KPI_RESULT_ERROR_TTL_SECONDS,
        );
        await this.waiters.finish(waitKeyOf(job, cacheApp), socketId, {
            event: errorEvent,
            data: { requestKey, message },
        });
    }
}
