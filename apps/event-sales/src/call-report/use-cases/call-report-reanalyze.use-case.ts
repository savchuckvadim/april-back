/**
 * Переразбор истории текущей версией промпта (план
 * ai/tasks/2026-10-19-ai-focus-plan.md, этап 1B; решение владельца 19.10):
 * готовые транскрипции домена за период × пилотные сотрудники, у которых
 * активный разбор другой серии промпта, разбираются заново тем же
 * фокус-разбором (CallAnalysisRerunService), новая запись `agent-analysis`
 * копирует ссылки старой (карточка смарта, дело, сущность, владелец), а
 * старая переводится в `superseded`.
 *
 * Режим «по списку» (03.12.2026, ручка reanalyze-calls): та же джоба, тот
 * же пул и та же запись результата, но кандидаты — ровно заданные
 * транскрипции домена с активным разбором, без проверки серии и методики;
 * статус — по ключу списка (у dryRun — свой), отчёт согласия версий не
 * строится, неполный итог — сбой без новой записи. Отбор
 * каждого режима — свой план (`call-report-reanalyze.plan.ts`,
 * `call-report-reanalyze-list.plan.ts`), исполнение общее.
 *
 * Правила:
 * - Битрикс не вызывается вовсе: карточки разборов не трогаются, алерты
 *   не шлются, смарт и таймлайн не меняются;
 * - квота на часть и бюджет времени 45 минут; остались кандидаты — джоба
 *   сама ставит продолжение (та же нагрузка, part + 1); повтор запуска
 *   безопасен — уже пересчитанные пропускаются по серии версии (у списка —
 *   по метке прогона в записи);
 * - три звонка одновременно (решение владельца 09.11.2026), после трёх
 *   сбоев подряд — по одному, после восьми — остановка части
 *   (call-report-reanalyze.pool.ts);
 * - статус прогона — запись `call-report-reanalysis-run`, обновляется
 *   после каждого звонка («переразобрано N из M, осталось ≈ X минут»);
 *   незаконченный прогон продолжается с теми же счётчиками и после
 *   перезапуска воркера; dryRun — кандидаты и оценка стоимости без модели;
 * - по окончании части по периоду — отчёт согласия старой и новой версии
 *   по парам окна (`ai-analytics-version-agreement`), по ключу на старую
 *   серию.
 *
 * `@Injectable` без bitrix-состояния.
 */
import { Injectable, Logger } from '@nestjs/common';
import {
    AiService,
    CallTypeRegistryService,
    TranscriptionStoreService,
} from '@lib/call-lib';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import {
    isReanalysisListJob,
    REANALYSIS_DEFAULTS,
    REANALYSIS_JOB_OPTIONS,
    reanalysisScopeLabel,
    reanalyzeJobId,
    type ReanalysisQueueJobData,
} from '@lib/sales-ai-analytics';
import {
    buildAnalysisVersions,
    buildRegistryHash,
    CALL_REPORT_REGISTRY_BUILTIN,
} from '../contracts/call-report-versions.const';
import { MethodologyRegistryService } from '@lib/call-lib/call-report/methodology';
import { CallAnalysisRerunService } from '../services/call-analysis-rerun.service';
import { CallReportReanalysisReportService } from '../services/call-report-reanalysis-report.service';
import { CallReportSettingsService } from '../services/call-report-settings.service';
import { ReanalysisCallWriter } from './call-report-reanalyze.call';
import { ReanalysisListPlanner } from './call-report-reanalyze-list.plan';
import {
    estimateReanalysisCostWithMethodology,
    reanalysisMethodologyOf,
    type ReanalysisMethodology,
} from './call-report-reanalyze.methodology';
import {
    ReanalysisPeriodPlanner,
    type ReanalysisRunPlan,
} from './call-report-reanalyze.plan';
import { runReanalysisPool } from './call-report-reanalyze.pool';
import {
    accountOutcome,
    toReanalyzeResult,
} from './call-report-reanalyze.status';
import type { CallReportReanalyzeResult } from './call-report-reanalyze.util';

export type { CallReportReanalyzeResult } from './call-report-reanalyze.util';

@Injectable()
export class CallReportReanalyzeUseCase {
    private readonly logger = new Logger(CallReportReanalyzeUseCase.name);
    private readonly periodPlanner: ReanalysisPeriodPlanner;
    private readonly listPlanner: ReanalysisListPlanner;
    private readonly calls: ReanalysisCallWriter;

    constructor(
        aiService: AiService,
        transcriptionStore: TranscriptionStoreService,
        rerunService: CallAnalysisRerunService,
        private readonly settingsService: CallReportSettingsService,
        private readonly callTypeRegistry: CallTypeRegistryService,
        private readonly reports: CallReportReanalysisReportService,
        private readonly queueDispatcher: QueueDispatcherService,
        private readonly methodologyRegistry: MethodologyRegistryService,
    ) {
        this.periodPlanner = new ReanalysisPeriodPlanner(
            transcriptionStore,
            reports,
        );
        this.listPlanner = new ReanalysisListPlanner(
            transcriptionStore,
            reports,
        );
        this.calls = new ReanalysisCallWriter(
            aiService,
            rerunService,
            this.logger,
        );
    }

    async execute(
        data: ReanalysisQueueJobData,
        now: Date = new Date(),
    ): Promise<CallReportReanalyzeResult> {
        const startedAt = Date.now();
        const versions = buildAnalysisVersions(
            await this.registryHash(data.domain),
        );
        const settings = await this.settingsService.resolve(data.domain);
        const methodology = await this.methodologyOf(data.domain);
        const plan: ReanalysisRunPlan = isReanalysisListJob(data)
            ? await this.listPlanner.plan({
                  data,
                  versions,
                  analysisRules: settings.analysisRules,
                  methodology,
                  now,
              })
            : await this.periodPlanner.plan({
                  data,
                  versions,
                  allowedUserIds: settings.allowedUserIds,
                  methodology,
                  now,
              });
        const { selection, status } = plan;
        let statusId = plan.statusId;
        if (data.dryRun === true) {
            status.estimate = estimateReanalysisCostWithMethodology(
                await this.reports.recentUsage(data.domain, now),
                selection.candidates.length,
                methodology,
                selection.methodologyOnly,
            );
            status.finished = true;
            statusId = await this.reports.saveStatus(status, statusId);
            return toReanalyzeResult(status, 0, [], statusId, startedAt);
        }
        statusId = await this.reports.saveStatus(status, statusId);

        const quota = data.quota ?? REANALYSIS_DEFAULTS.quota;
        const recordId = statusId;
        const pool = await runReanalysisPool(
            selection.candidates.slice(0, quota),
            candidate =>
                this.calls.reanalyze(
                    candidate,
                    versions,
                    settings,
                    plan.runKey,
                ),
            async (outcome, elapsedMs, state) => {
                // Статус — после каждого звонка: панель показывает «N из M,
                // осталось ≈ X минут», а перезапуск воркера ничего не теряет.
                accountOutcome(status, outcome, elapsedMs, state);
                status.updatedAt = new Date().toISOString();
                await this.reports.saveStatus(status, recordId);
            },
            {
                concurrency: REANALYSIS_DEFAULTS.concurrency,
                serialAfterFailures: REANALYSIS_DEFAULTS.serialAfterFailures,
                stopAfterFailures: REANALYSIS_DEFAULTS.stopAfterFailures,
                timeBudgetMs: REANALYSIS_DEFAULTS.timeBudgetMs,
                startedAt,
                now: () => Date.now(),
            },
        );
        status.timeBudgetHit = pool.timeBudgetHit;
        status.stopped = pool.stopped;
        const { processed, doneInPart } = pool;

        // Продолжение — только если часть что-то смогла и не остановлена
        // серией сбоев: иначе упорный сбой крутил бы цепочку бесконечно.
        const remaining = selection.candidates.length - processed;
        status.continuedWith =
            remaining > 0 && doneInPart > 0 && !pool.stopped
                ? await this.dispatchContinuation(data, status.part + 1)
                : null;
        // Отчёт согласия версий — только у периода: у списка пары не той
        // природы и смешались бы с отчётами периодов того же ключа серии.
        const reportIds =
            plan.agreementIds === null
                ? []
                : await this.reports.writeAgreementReports(
                      data.domain,
                      plan.agreementIds,
                      versions,
                      now,
                  );
        // Остановленная серией сбоев часть — не конец прогона: панель покажет
        // «остановился», а повторный запуск продолжит счётчики.
        status.finished = status.continuedWith === null && !pool.stopped;
        status.updatedAt = new Date().toISOString();
        await this.reports.saveStatus(status, statusId);
        const result = toReanalyzeResult(
            status,
            processed,
            reportIds,
            statusId,
            startedAt,
        );
        this.logger.log(
            `Переразбор ${data.domain} ${reanalysisScopeLabel(data)} часть ${status.part}: ` +
                `кандидатов ${result.candidates}, сделано ${doneInPart}, ` +
                `сбоев ${status.failed}, одновременно ${pool.concurrency}, ` +
                `продолжение ${result.continuedWith ?? '—'}`,
        );

        return result;
    }

    /** Продолжение той же нагрузкой; jobId несёт номер части. */
    private async dispatchContinuation(
        data: ReanalysisQueueJobData,
        part: number,
    ): Promise<string> {
        const payload: ReanalysisQueueJobData = { ...data, part };
        const jobId = reanalyzeJobId(payload);
        await this.queueDispatcher.dispatch(
            QueueNames.CALL_REPORT,
            JobNames.CALL_REPORT_REANALYZE,
            payload,
            jobId,
            REANALYSIS_JOB_OPTIONS,
        );
        return jobId;
    }

    /** Методика портала для отбора; реестр недоступен — отбор без методики. */
    private async methodologyOf(
        domain: string,
    ): Promise<ReanalysisMethodology | null> {
        try {
            const resolved = await this.methodologyRegistry.resolve(domain);
            return resolved ? reanalysisMethodologyOf(resolved) : null;
        } catch (error) {
            this.logger.warn(
                `Реестр методик недоступен (${domain}): ${(error as Error).message} — подсчёт без методики`,
            );
            return null;
        }
    }

    /** Хэш реестра типов домена; реестр недоступен — builtin (как в процессоре). */
    private async registryHash(domain: string): Promise<string> {
        try {
            const registry = await this.callTypeRegistry.resolve(domain);

            return buildRegistryHash(registry.codes);
        } catch (error) {
            this.logger.warn(
                `Реестр типов недоступен (${domain}): ${(error as Error).message}`,
            );

            return CALL_REPORT_REGISTRY_BUILTIN;
        }
    }
}
