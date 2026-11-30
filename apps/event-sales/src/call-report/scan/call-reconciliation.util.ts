import {
    CALL_MISSING_LIST_LIMIT,
    durationBucketOf,
    emptyReconciliationCounts,
    type CallMissingCall,
    type CallMissingOwner,
    type CallReconciliation,
    type CallReconciliationCounts,
} from '@lib/call-lib/call-report/call-catch-up';
import {
    AGENT_ANALYSIS_TYPE,
    CALL_CLASSIFY_TYPE,
    isSupersededRecord,
    pickActiveAnalysis,
    type AiEntityDto,
    type TranscriptionPipelineStateView,
} from '@lib/call-lib';
import { IRRELEVANT_CALL_TYPE } from '../services/call-duration-gate.util';
import type { VoximplantCallRow } from '../services/voximplant-calls.service';
import type { CallScanOutcome, CallScanOutcomes } from './call-scan-outcome';

/** Итог по готовой расшифровке: есть ли действующий разбор и признана ли «не разговором о продаже». */
export interface CallVerdict {
    analyzed: boolean;
    notSalesTalk: boolean;
}

/** Причины, по которым звонка у нас нет, — словами, без кодов. */
export const MISSING_REASONS = {
    noActivity: 'У звонка нет дела в Битриксе.',
    activityMissing: 'Дело звонка не найдено в Битриксе.',
    tooFresh:
        'Звонок закончился недавно — возьмётся одним из следующих обходов.',
    noAudio: 'У дела нет записи разговора.',
    nonDeal:
        'Дело не у сделки и не у лида, а настройка «брать все звонки сотрудников» выключена.',
    taken: 'Подходит под правила — возьмётся при запуске догона.',
    unknown: 'Скан этот звонок не рассматривал.',
} as const;

/** Причина, почему у нас нет строки по звонку. */
export function missingReasonOf(
    row: Pick<VoximplantCallRow, 'CRM_ACTIVITY_ID'>,
    outcome: CallScanOutcome | undefined,
): string {
    if (!row.CRM_ACTIVITY_ID) return MISSING_REASONS.noActivity;
    switch (outcome?.kind) {
        case 'tooFresh':
            return MISSING_REASONS.tooFresh;
        case 'activityMissing':
            return MISSING_REASONS.activityMissing;
        case 'skipped':
            return outcome.reason === 'noAudio'
                ? MISSING_REASONS.noAudio
                : MISSING_REASONS.nonDeal;
        case 'taken':
            return MISSING_REASONS.taken;
        default:
            return MISSING_REASONS.unknown;
    }
}

/** К чему привязано дело звонка: по решению скана; дело не запрашивалось — unknown. */
export function ownerOfOutcome(
    row: Pick<VoximplantCallRow, 'CRM_ACTIVITY_ID'>,
    outcome: CallScanOutcome | undefined,
): CallMissingOwner {
    if (!row.CRM_ACTIVITY_ID) return 'none';
    return outcome?.kind === 'skipped' || outcome?.kind === 'taken'
        ? outcome.ownerKind
        : 'unknown';
}

/** Уверенность классификатора из записи; нет числа — 1 (запись признаёт тип безусловно). */
const confidenceOf = (record: AiEntityDto): number => {
    const value = (record.user_result as { confidence?: unknown } | null)
        ?.confidence;
    return typeof value === 'number' && Number.isFinite(value) ? value : 1;
};

/**
 * Итог по записям ais одной расшифровки: действующий глубокий разбор есть —
 * «разобрано»; действующая (самая новая) классификация «нерелевантный» с
 * уверенностью не ниже порога портала — «не разговор о продаже».
 */
export function verdictOf(
    records: readonly AiEntityDto[],
    irrelevantConfidence: number,
): CallVerdict {
    const classification = records
        .filter(
            record =>
                record.type === CALL_CLASSIFY_TYPE &&
                !isSupersededRecord(record),
        )
        .sort((a, b) => Number(b.id) - Number(a.id))[0];
    return {
        analyzed: pickActiveAnalysis(records, AGENT_ANALYSIS_TYPE) !== null,
        notSalesTalk:
            classification?.result === IRRELEVANT_CALL_TYPE &&
            confidenceOf(classification) >= irrelevantConfidence,
    };
}

export interface ReconciliationInput {
    /** Звонки телефонии выбранных сотрудников за период. */
    rows: readonly VoximplantCallRow[];
    /** Состояния строк расшифровок по номеру дела. */
    states: ReadonlyMap<string, TranscriptionPipelineStateView>;
    /** Итоги по готовым расшифровкам (ключ — номер строки). */
    verdicts: ReadonlyMap<string, CallVerdict>;
    outcomes: CallScanOutcomes;
}

/** Учесть звонок в счётчиках сверки по состоянию его строки. */
function tally(
    counts: CallReconciliationCounts,
    state: TranscriptionPipelineStateView | undefined,
    verdict: CallVerdict | undefined,
): void {
    counts.telephony++;
    if (!state) {
        counts.missing++;
        return;
    }
    switch (state.status) {
        case 'done':
            counts.transcribed++;
            if (verdict?.analyzed) counts.analyzed++;
            if (verdict?.notSalesTalk) counts.notSalesTalk++;
            return;
        case 'queued':
            counts.queued++;
            return;
        case 'processing':
            counts.processing++;
            return;
        default:
            counts.error++;
    }
}

/**
 * Сверка с телефонией: счётчики по всем звонкам и по группам длительности,
 * плюс список звонков без строки (старые первыми, не больше лимита).
 * Чистая функция по уже прочитанным данным.
 */
export function buildReconciliation(
    input: ReconciliationInput,
): CallReconciliation {
    const total = emptyReconciliationCounts();
    const byDuration = {
        upTo3Min: emptyReconciliationCounts(),
        from3to10Min: emptyReconciliationCounts(),
        from10to25Min: emptyReconciliationCounts(),
        from25Min: emptyReconciliationCounts(),
    };
    const missingCalls: CallMissingCall[] = [];
    for (const row of input.rows) {
        const state = row.CRM_ACTIVITY_ID
            ? input.states.get(String(Number(row.CRM_ACTIVITY_ID)))
            : undefined;
        const durationSec = Number(row.CALL_DURATION ?? 0) || 0;
        const verdict = state ? input.verdicts.get(state.id) : undefined;
        tally(total, state, verdict);
        tally(byDuration[durationBucketOf(durationSec)], state, verdict);
        if (state || missingCalls.length >= CALL_MISSING_LIST_LIMIT) continue;
        const outcome = input.outcomes.get(row.CALL_ID);
        const userId = Number(row.PORTAL_USER_ID);
        missingCalls.push({
            startedAt: row.CALL_START_DATE ?? null,
            durationSec,
            userId: Number.isFinite(userId) && userId > 0 ? userId : null,
            owner: ownerOfOutcome(row, outcome),
            reason: missingReasonOf(row, outcome),
        });
    }
    return {
        total,
        byDuration,
        missingTotal: total.missing,
        missingCalls,
    };
}
