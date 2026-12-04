/**
 * Статус части переразбора и итог джобы (вынесено из
 * `call-report-reanalyze.util.ts` по лимиту файла): начальный статус поверх
 * незаконченного прогона, учёт итога звонка, оценка «осталось» и итог
 * части. Общие у прогона по периоду, по списку и догона фактов (B4).
 *
 * Без DI, Bitrix и `new Date()` (кроме длительности итога части).
 */
import {
    REANALYSIS_DEFAULTS,
    versionSeriesDate,
    type AnalysisVersions,
    type ReanalysisJobData,
    type ReanalysisRunStatus,
    type ReanalysisSkipCounts,
} from '@lib/sales-ai-analytics';
import type {
    ReanalysisOneOutcome,
    ReanalysisPoolState,
} from './call-report-reanalyze.pool';
import type {
    CallReportReanalyzeResult,
    ReanalysisSelection,
} from './call-report-reanalyze.util';

const MINUTE_MS = 60 * 1000;

/** Всего пропусков по причинам. */
export function skippedTotal(skippedBy: ReanalysisSkipCounts): number {
    return Object.values(skippedBy).reduce(
        (sum: number, value) => sum + (value ?? 0),
        0,
    );
}

/**
 * Статус части: незаконченный прогон той же версии продолжается — счётчики
 * (done/failed/tokens/price/processingMs/startedAt) идут дальше, номер
 * части растёт от прошлой записи. Так ни запуск после перезапуска воркера,
 * ни повторное нажатие кнопки не выглядят как «часть 1 с нуля»
 * (09.11.2026). Законченный или dryRun-прогон не продолжается, и dryRun сам
 * ничего не продолжает — у подсчёта без модели счётчики всегда с нуля.
 */
export function initialRunStatus(input: {
    data: ReanalysisJobData;
    versions: AnalysisVersions;
    roster: number[] | null;
    selection: ReanalysisSelection;
    previous: ReanalysisRunStatus | null;
    now: Date;
}): ReanalysisRunStatus {
    const { data, versions, selection, previous, now } = input;
    const carry =
        data.dryRun !== true &&
        previous !== null &&
        !previous.finished &&
        !previous.dryRun &&
        previous.promptVersion === versions.prompt;
    const part = carry ? previous.part + 1 : (data.part ?? 1);
    const done = carry ? previous.done : 0;
    return {
        domain: data.domain,
        from: data.from,
        to: data.to,
        userIds: input.roster,
        dryRun: data.dryRun === true,
        promptVersion: versions.prompt,
        series: versionSeriesDate(versions.prompt),
        part,
        candidates: selection.candidates.length,
        done,
        failed: carry ? previous.failed : 0,
        skipped: skippedTotal(selection.skippedBy),
        skippedBy: selection.skippedBy,
        tokens: carry ? previous.tokens : 0,
        price: carry ? previous.price : 0,
        startedAt: carry ? previous.startedAt : now.toISOString(),
        updatedAt: now.toISOString(),
        finished: false,
        lastError: carry ? previous.lastError : null,
        timeBudgetHit: false,
        continuedWith: null,
        estimate: null,
        total: done + selection.candidates.length,
        processingMs: carry ? (previous.processingMs ?? 0) : 0,
        etaMinutes: null,
        concurrency: REANALYSIS_DEFAULTS.concurrency,
        stopped: false,
    };
}

/**
 * Оценка оставшегося времени, минут: среднее чистое время звонка с начала
 * прогона × остаток ÷ одновременность; null — ни одного обработанного.
 */
export function etaMinutesOf(
    status: Pick<
        ReanalysisRunStatus,
        'total' | 'done' | 'failed' | 'processingMs' | 'concurrency'
    >,
): number | null {
    const processed = status.done + status.failed;
    const processingMs = status.processingMs ?? 0;
    if (processed === 0 || processingMs <= 0) return null;
    const remaining = Math.max((status.total ?? 0) - status.done, 0);
    const perCallMs = processingMs / processed;
    const concurrency = Math.max(status.concurrency ?? 1, 1);

    return Math.ceil((remaining * perCallMs) / concurrency / MINUTE_MS);
}

/**
 * Учёт итога одного звонка в статусе прогона: счётчики, расход, чистое
 * время, одновременность пула и оценка «осталось». Остановка части после
 * серии сбоев попадает в lastError — её видно в панели запуска.
 */
/** Счётчики части прогона — общие у переразбора и догона фактов (B4). */
export type RunProgressStatus = Pick<
    ReanalysisRunStatus,
    | 'done'
    | 'failed'
    | 'tokens'
    | 'price'
    | 'lastError'
    | 'processingMs'
    | 'concurrency'
    | 'etaMinutes'
    | 'total'
>;
export function accountOutcome(
    status: RunProgressStatus,
    outcome: ReanalysisOneOutcome,
    elapsedMs: number,
    pool: ReanalysisPoolState,
): void {
    status.processingMs = (status.processingMs ?? 0) + Math.max(elapsedMs, 0);
    if (outcome.ok) {
        status.done += 1;
        status.tokens += outcome.usage.tokens_count ?? 0;
        status.price += outcome.usage.price ?? 0;
    } else {
        status.failed += 1;
        status.lastError = pool.stopped
            ? `${outcome.error} — остановлено после ${pool.failStreak} сбоев подряд`
            : outcome.error;
    }
    status.concurrency = pool.concurrency;
    status.etaMinutes = etaMinutesOf(status);
}

/** Итог части из статуса. */
export function toReanalyzeResult(
    status: ReanalysisRunStatus,
    processed: number,
    reportIds: string[],
    statusId: string,
    startedAt: number,
): CallReportReanalyzeResult {
    return {
        domain: status.domain,
        from: status.from,
        to: status.to,
        part: status.part,
        promptVersion: status.promptVersion,
        dryRun: status.dryRun,
        candidates: status.candidates,
        processed,
        done: status.done,
        failed: status.failed,
        skipped: status.skipped,
        tokens: status.tokens,
        price: status.price,
        timeBudgetHit: status.timeBudgetHit,
        continuedWith: status.continuedWith,
        statusId,
        reportIds,
        elapsedMs: Date.now() - startedAt,
    };
}
