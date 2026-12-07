/**
 * Чистые помощники переразбора истории (план 2026-10-19-ai-focus-plan.md,
 * этап 1B): окно дат портала и отбор кандидатов по сериям версий. Статус
 * части и итог джобы — `call-report-reanalyze.status.ts` (реэкспорт ниже —
 * для прежних импортов), отбор по списку — `call-report-reanalyze-list.util.ts`.
 * Сборка записи, оценка стоимости и пары отчёта —
 * `call-report-reanalyze.record.ts`.
 *
 * Без DI, Bitrix и `new Date()`.
 */
import { AGENT_ANALYSIS_TYPE, pickActiveAnalysis } from '@lib/call-lib';
import {
    dateKeyOf,
    REANALYSIS_PERIOD_SKIP_REASONS,
    versionSeriesDate,
    type ReanalysisManualCallType,
    type ReanalysisPeriodSkipReason,
    type ReanalysisSkipCounts,
} from '@lib/sales-ai-analytics';
import {
    isMethodologyStale,
    type ReanalysisMethodology,
} from './call-report-reanalyze.methodology';
import { promptVersionOf } from './call-report-retest.util';

export {
    accountOutcome,
    etaMinutesOf,
    initialRunStatus,
    skippedTotal,
    toReanalyzeResult,
    type RunProgressStatus,
} from './call-report-reanalyze.status';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Запись ais в объёме, нужном переразбору (старая запись — источник ссылок). */
export interface ReanalysisRecordView {
    id: string;
    status?: string | null;
    type?: string | null;
    transcription_id?: string | null;
    user_result: unknown;
    report_item_id?: string | null;
    activity_id?: string | null;
    entity_type?: string | null;
    entity_id?: number | null;
    user_id?: number | null;
}

/** Лёгкая строка транскрипции в объёме отбора. */
export interface ReanalysisTranscriptionView {
    id: string;
    userId: string | null;
    callStartedAt: Date | null;
    createdAt: Date | null;
}

export interface ReanalysisCandidate {
    transcriptionId: string;
    userId: string | null;
    /** Активная старая запись разбора (будет помечена superseded). */
    old: ReanalysisRecordView;
    oldPromptVersion: string | null;
    oldSeries: string | null;
    /**
     * Тип звонка, заданный вручную в прогоне по списку (`callTypes`): по
     * нему идёт задание, он пишется в новую запись. У периода поля нет.
     */
    callType?: ReanalysisManualCallType;
}

export interface ReanalysisSelection {
    candidates: ReanalysisCandidate[];
    /** Пропуски по причинам режима (период и список — свои наборы). */
    skippedBy: ReanalysisSkipCounts;
    /**
     * Из кандидатов — разборы ТЕКУЩЕЙ версии промпта, сделанные без прохода
     * методики портала (или с другой её версией).
     */
    methodologyOnly: number;
}

/** Итог части прогона — в лог и в результат джобы. */
export interface CallReportReanalyzeResult {
    domain: string;
    from: string;
    to: string;
    part: number;
    promptVersion: string;
    dryRun: boolean;
    candidates: number;
    /** Обработано в этой части (успех + сбой). */
    processed: number;
    done: number;
    failed: number;
    skipped: number;
    tokens: number;
    price: number;
    timeBudgetHit: boolean;
    /** jobId продолжения; null — кандидатов не осталось или часть ничего не смогла. */
    continuedWith: string | null;
    statusId: string;
    /** id записей отчёта согласия версий (по старой серии). */
    reportIds: string[];
    elapsedMs: number;
}

/** Нули по причинам отбора периода. */
export function emptySkipCounts(): Record<ReanalysisPeriodSkipReason, number> {
    return Object.fromEntries(
        REANALYSIS_PERIOD_SKIP_REASONS.map(reason => [reason, 0]),
    ) as Record<ReanalysisPeriodSkipReason, number>;
}

/** Кандидат из транскрипции и её активной записи разбора. */
export function reanalysisCandidateOf(
    transcription: Pick<ReanalysisTranscriptionView, 'id' | 'userId'>,
    old: ReanalysisRecordView,
): ReanalysisCandidate {
    const oldPromptVersion = promptVersionOf(old.user_result);
    return {
        transcriptionId: transcription.id,
        userId: transcription.userId,
        old,
        oldPromptVersion,
        oldSeries:
            oldPromptVersion === null
                ? null
                : versionSeriesDate(oldPromptVersion),
    };
}

/**
 * Границы выборки из БД по датам портала: сутки запаса с каждой стороны
 * (UTC), точный отбор — по ключу дня в поясе портала (`dayKeyInWindow`).
 */
export function windowBounds(
    from: string,
    to: string,
): { from: Date; to: Date } {
    return {
        from: new Date(Date.parse(`${from}T00:00:00.000Z`) - DAY_MS),
        to: new Date(Date.parse(`${to}T00:00:00.000Z`) + 2 * DAY_MS),
    };
}

/** Дата звонка попадает в [from; to] по дням в поясе портала; без даты — нет. */
export function dayKeyInWindow(
    date: Date | null,
    from: string,
    to: string,
    timeZone: string,
): boolean {
    if (date === null) return false;
    const key = dateKeyOf(date, timeZone);
    return key >= from && key <= to;
}

/** Сотрудник в списке; список null — все; без владельца при списке — нет. */
export function isInRoster(
    userId: string | null,
    roster: readonly number[] | null,
): boolean {
    if (roster === null) return true;
    return userId !== null && roster.includes(Number(userId));
}

/** Записи agent-analysis по транскрипциям. */
export function analysisByTranscription<T extends ReanalysisRecordView>(
    records: readonly T[],
): Map<string, T[]> {
    const grouped = new Map<string, T[]>();
    for (const record of records) {
        if (record.type !== AGENT_ANALYSIS_TYPE || !record.transcription_id) {
            continue;
        }
        const key = String(record.transcription_id);
        const list = grouped.get(key) ?? [];
        list.push(record);
        grouped.set(key, list);
    }
    return grouped;
}

/**
 * Кандидаты переразбора: транскрипции окна × сотрудники списка, у которых
 * активный разбор ДРУГОЙ ВЕРСИИ промпта (строка `versions.prompt` ≠
 * текущей) или без версий — серия тут не важна: владелец просил
 * пересчитать историю именно текущей версией, а серии накопленной
 * истории объединены (AI_ANALYSIS_SERIES_START). Без разбора — пропуск
 * (короткие/нерелевантные заново не разбираем); активный разбор текущей
 * версии — пропуск (повтор запуска безопасен), кроме случая, когда на
 * портале выбрана методика, применимая к типу звонка, а разбор сделан без
 * её прохода: такой звонок — тоже кандидат.
 */
export function selectReanalysisCandidates(input: {
    transcriptions: readonly ReanalysisTranscriptionView[];
    records: readonly ReanalysisRecordView[];
    currentPromptVersion: string;
    roster: readonly number[] | null;
    /** Методика портала; нет поля или null — методика не выбрана. */
    methodology?: ReanalysisMethodology | null;
}): ReanalysisSelection {
    const grouped = analysisByTranscription(input.records);
    const skippedBy = emptySkipCounts();
    const candidates: ReanalysisCandidate[] = [];
    let methodologyOnly = 0;
    for (const transcription of input.transcriptions) {
        if (!isInRoster(transcription.userId, input.roster)) {
            skippedBy.notInRoster += 1;
            continue;
        }
        const own = grouped.get(transcription.id) ?? [];
        if (own.length === 0) {
            skippedBy.noAnalysis += 1;
            continue;
        }
        const old = pickActiveAnalysis(own);
        if (old === null) {
            skippedBy.noActive += 1;
            continue;
        }
        if (promptVersionOf(old.user_result) === input.currentPromptVersion) {
            if (!isMethodologyStale(old.user_result, input.methodology)) {
                skippedBy.upToDate += 1;
                continue;
            }
            methodologyOnly += 1;
        }
        candidates.push(reanalysisCandidateOf(transcription, old));
    }
    return { candidates, skippedBy, methodologyOnly };
}
