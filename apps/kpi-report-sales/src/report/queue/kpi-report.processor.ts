import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { QueueNames } from 'src/modules/queue/constants/queue-names.enum';
import { JobNames } from 'src/modules/queue/constants/job-names.enum';
import { WsService } from '@/core/ws';
import { PBXService } from '@/modules/pbx';
import { runAsInteractive } from '@lib/core/call-context';
import { ReportKpiUseCase } from '../use-cases/kpi-report.use-case';
import { CallingStatisticUseCase } from '../use-cases/kpi-calling-statistic.use-case';
import { ReportRecountMarkService } from '../cache/report-recount-mark.service';
import { ReportRecountGuard } from './report-recount.guard';
import { ReportResultCacheService } from '../cache/report-result-cache.service';
import { buildReportDonePayload } from '../cache/report-done-payload.util';
import { normalizeReportPeriod } from '../../shared/lib/date-util';
import {
    CALLING_STAT_CACHE_APP,
    KPI_REPORT_BITRIX_TIMEOUT_MS,
    KPI_REPORT_CACHE_APP,
    KPI_REPORT_WS_EVENTS,
    KPI_RESULT_ERROR_TTL_SECONDS,
} from '../constants/report-queue.const';
import { CallingStatisticJob, ReportKpiJob } from '../dto/report-kpi.job.dto';
import { resolveReportViewOptions } from '../lib/report-view-options';
import {
    DayStoreCheckDispatcher,
    type DayStoreReportForCheck,
} from '../../day-store/services/day-store-check-dispatcher.service';
import { DayStoreReportSource } from '../../day-store/report-source/day-store-report.source';

/**
 * Воркер KPI-отчёта и статистики звонков (очередь SALES_KPI_REPORT,
 * паттерн — SalesFinanceQueueProcessor). Весь compute здесь: bitrix
 * per-job через pbx.init(domain), результат пишется в кэш use-case'ом
 * (write-through) и уходит клиенту по WS на socketId.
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
 * Портал с хранилищем в режиме `on` — обе задачи интерактив
 * (`runAsInteractive`, 16.12): человек ждёт отчёт у экрана, а очередь вне
 * HTTP-запроса по умолчанию считалась бы фоном — паузы до 10 с после
 * каждого тяжёлого ответа Битрикса и место за кронами в ограничителе.
 * Таймаут одного обращения — свой (`KPI_REPORT_BITRIX_TIMEOUT_MS`).
 * Остальные порталы (off, shadow) — фон, как раньше: там весь отчёт идёт
 * через Битрикс, и паузы фона берегут лимит времени его методов (480 с за
 * 10 минут). Дочитка хранилища, запущенная отчётом, сама понижает класс до
 * фона (`DayStoreTopUpFlights`).
 */
@Processor(QueueNames.SALES_KPI_REPORT)
export class SalesKpiReportQueueProcessor {
    private readonly logger = new Logger(SalesKpiReportQueueProcessor.name);

    constructor(
        private readonly ws: WsService,
        private readonly pbx: PBXService,
        private readonly resultCache: ReportResultCacheService,
        private readonly dayStoreChecks: DayStoreCheckDispatcher,
        private readonly dayStore: DayStoreReportSource,
        private readonly recounts: ReportRecountMarkService,
    ) {}

    @Process(JobNames.SALES_KPI_REPORT_GENERATE)
    handleReport(job: Job<ReportKpiJob>): Promise<void> {
        return this.classed(job.data.domain, () => this.generateReport(job));
    }

    @Process(JobNames.SALES_CALLING_STATISTIC)
    handleCallingStatistic(job: Job<CallingStatisticJob>): Promise<void> {
        return this.classed(job.data.domain, () =>
            this.generateCallingStatistic(job),
        );
    }

    /**
     * Класс вызовов задачи: хранилище портала `on` — интерактив со своим
     * таймаутом обращения; иначе (и если режим не прочитан) — фон, как раньше.
     */
    private async classed(
        domain: string,
        work: () => Promise<void>,
    ): Promise<void> {
        if (!(await this.dayStore.isOn(domain))) return work();
        return runAsInteractive(`queue:${QueueNames.SALES_KPI_REPORT}`, work, {
            requestTimeoutMs: KPI_REPORT_BITRIX_TIMEOUT_MS,
        });
    }

    private async generateReport(job: Job<ReportKpiJob>): Promise<void> {
        const { domain, filters, socketId, requestKey } = job.data;
        this.logger.log(`SALES_KPI_REPORT_GENERATE: ${domain}`);
        const recount = this.recountOf(job, KPI_REPORT_CACHE_APP);
        try {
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
            );
            const data = await useCase.generateKpiReport(filters, new Date(), {
                forceRefresh: job.data.forceRefresh === true,
                dayStore: job.data.dayStore === true,
            });
            if (await recount.superseded()) return;
            await recount.finish();
            this.notify(
                socketId,
                KPI_REPORT_WS_EVENTS.REPORT_DONE,
                buildReportDonePayload(
                    requestKey,
                    data,
                    // filters уже нормализованы контроллером (dateTo — ISO
                    // включительно); повторная нормализация идемпотентна.
                    normalizeReportPeriod(filters.dateFrom, filters.dateTo)
                        .toIsoInclusive,
                    new Date(),
                ),
            );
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
                },
            );
            if (await recount.superseded()) return;
            await recount.finish();
            this.notify(
                socketId,
                KPI_REPORT_WS_EVENTS.CALLING_DONE,
                buildReportDonePayload(
                    requestKey,
                    data,
                    normalizeReportPeriod(filters.dateFrom, filters.dateTo)
                        .toIsoInclusive,
                    new Date(),
                ),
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

    private notify(
        socketId: string | undefined,
        event: string,
        data: unknown,
    ): void {
        if (!socketId) return;
        this.ws.sendToClient(socketId, { event, data });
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
        this.notify(socketId, errorEvent, { requestKey, message });
    }
}
