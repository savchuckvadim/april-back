import {
    conversationTimeMs,
    type TranscriptionConversationCandidate,
    type TranscriptionConversationKey,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import {
    buildConversationChain,
    type ConversationCandidate,
    type ConversationChainOptions,
} from './conversation-chain.util';
import { CONVERSATION_CANDIDATE_RADIUS_MS } from './conversation-service.const';
import { singleSourceOf } from './conversation-source.util';

/**
 * Работа со строками расшифровок при сборке разговора: чем искать соседей
 * якоря, в каком отрезке времени и какие записи цепочки годятся для склейки.
 * Чистые функции: без DI, Bitrix и Prisma.
 */

/** Отрезок времени звонков, в котором ищем соседей якоря. */
export interface ConversationSearchRange {
    from: Date;
    to: Date;
}

/** Запись годится для склейки: строка есть и в ней есть текст расшифровки. */
export function isUsableRow(
    row: TranscriptionPipelineView | null,
): row is TranscriptionPipelineView {
    return row !== null && singleSourceOf(row).transcript.trim() !== '';
}

const isFilled = (value: string | null): value is string =>
    value !== null && value.trim() !== '';

/**
 * Чем искать соседей: менеджер и сущность CRM строки. Не задано что-то одно —
 * null (без менеджера или сделки склеивать нельзя).
 */
export function conversationKeyOf(
    row: TranscriptionPipelineView,
): TranscriptionConversationKey | null {
    const { userId, entityType, entityId } = row;
    if (!isFilled(userId) || !isFilled(entityType) || !isFilled(entityId)) {
        return null;
    }

    return { userId, entityType, entityId };
}

/**
 * Отрезок поиска соседей: время звонка ± CONVERSATION_CANDIDATE_RADIUS_MS.
 * Времени нет или оно «Invalid Date» — null.
 */
export function searchRangeOf(
    callStartedAt: Date | null,
): ConversationSearchRange | null {
    const startedMs = conversationTimeMs(callStartedAt);
    if (startedMs === null) return null;

    return {
        from: new Date(startedMs - CONVERSATION_CANDIDATE_RADIUS_MS),
        to: new Date(startedMs + CONVERSATION_CANDIDATE_RADIUS_MS),
    };
}

/** Подряд идущие годные записи вокруг якоря и место якоря среди них. */
export interface UsableRowsAround {
    rows: TranscriptionPipelineView[];
    anchorIndex: number;
}

/**
 * Годная часть цепочки: от якоря в обе стороны, пока записи годятся (нашлись
 * и не пусты). Цепочка рвётся на первой негодной записи — дальше не смотрим.
 * Негодный сам якорь — null.
 */
export function usableRowsAround(
    rows: readonly (TranscriptionPipelineView | null)[],
    anchorIndex: number,
): UsableRowsAround | null {
    if (!isUsableRow(rows[anchorIndex] ?? null)) return null;
    let from = anchorIndex;
    while (from > 0 && isUsableRow(rows[from - 1])) from -= 1;
    let to = anchorIndex;
    while (to < rows.length - 1 && isUsableRow(rows[to + 1])) to += 1;
    const usable: TranscriptionPipelineView[] = [];
    for (const row of rows.slice(from, to + 1)) {
        if (isUsableRow(row)) usable.push(row);
    }

    return { rows: usable, anchorIndex: anchorIndex - from };
}

/** Кандидаты из хранилища → кандидаты цепочки записей по времени. */
export function toChainCandidates(
    candidates: readonly TranscriptionConversationCandidate[],
): ConversationCandidate[] {
    return candidates.map(candidate => ({
        transcriptionId: candidate.id,
        startedAt: candidate.callStartedAt,
        durationSec: candidate.durationSec,
    }));
}

/**
 * Сколько записей подряд рядом с якорем, если их число не ограничивать, —
 * когда это больше предела (цепочка — не разговор, чистая функция вернула
 * один якорь). Не больше предела или якоря нет — null.
 */
export function overlongChainLength(
    anchorId: number,
    candidates: readonly ConversationCandidate[],
    options: ConversationChainOptions,
): number | null {
    const unlimited = buildConversationChain(anchorId, candidates, {
        ...options,
        maxRecords: Number.MAX_SAFE_INTEGER,
    });

    return unlimited.length > options.maxRecords ? unlimited.length : null;
}
