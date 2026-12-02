import {
    conversationTimeMs,
    type TranscriptionConversationCandidate,
    type TranscriptionConversationQuery,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import {
    buildConversationChain,
    type ConversationCandidate,
    type ConversationChainOptions,
} from './conversation-chain.util';
import {
    CONVERSATION_MAX_RECORDS,
    CONVERSATION_OTHER_ENTITY_GAP_SEC,
} from './conversation.const';
import { CONVERSATION_CANDIDATE_RADIUS_MS } from './conversation-service.const';
import { singleSourceOf } from './conversation-source.util';

/**
 * Работа со строками расшифровок при сборке разговора: чем искать соседей
 * якоря, в каком отрезке времени, с каким окном ставить их в цепочку и какие
 * записи цепочки годятся для склейки. Чистые функции: без DI, Bitrix и Prisma.
 */

/** Отрезок времени звонков, в котором ищем соседей якоря. */
export interface ConversationSearchRange {
    from: Date;
    to: Date;
}

/** Якорь для поиска соседей: менеджер и сущность CRM, к которой привязан звонок. */
export interface ConversationAnchorKey {
    userId: string;
    entityType: string;
    entityId: string;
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
 * Сущность CRM одной строкой («deal:9001»): так сравниваются записи цепочки.
 * Не задан тип или номер — null.
 */
export function conversationEntityOf(
    entityType: string | null,
    entityId: string | null,
): string | null {
    return isFilled(entityType) && isFilled(entityId)
        ? `${entityType}:${entityId}`
        : null;
}

/** Сущность CRM строки расшифровки одной строкой; не задана — null. */
export const rowEntityOf = (
    row: Pick<TranscriptionPipelineView, 'entityType' | 'entityId'>,
): string | null => conversationEntityOf(row.entityType, row.entityId);

/**
 * Записи привязаны к разным сущностям CRM (или у одной из них сущность не
 * задана) — пара найдена по ослабленному ключу.
 */
export function isOtherEntity(
    left: Pick<TranscriptionPipelineView, 'entityType' | 'entityId'>,
    right: Pick<TranscriptionPipelineView, 'entityType' | 'entityId'>,
): boolean {
    const entity = rowEntityOf(left);

    return entity === null || entity !== rowEntityOf(right);
}

/**
 * Менеджер и сущность CRM якоря. Не задано что-то одно — null (без менеджера
 * или сущности склеивать нельзя).
 */
export function conversationKeyOf(
    row: TranscriptionPipelineView,
): ConversationAnchorKey | null {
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

/**
 * Запрос соседей якоря к хранилищу: записи того же менеджера (любой сущности
 * CRM) рядом по времени. У якоря нет менеджера, сущности или времени — null.
 */
export function conversationQueryOf(
    anchor: TranscriptionPipelineView,
): TranscriptionConversationQuery | null {
    const key = conversationKeyOf(anchor);
    const range = searchRangeOf(anchor.callStartedAt);
    if (key === null || range === null || anchor.callStartedAt === null) {
        return null;
    }

    return { userId: key.userId, around: anchor.callStartedAt, ...range };
}

/**
 * Параметры цепочки: окно одной сущности — из настройки, записей — не больше
 * CONVERSATION_MAX_RECORDS, окно разных сущностей — не больше
 * CONVERSATION_OTHER_ENTITY_GAP_SEC и не шире окна одной сущности.
 */
export function conversationChainOptionsOf(
    windowSec: number,
): ConversationChainOptions {
    return {
        windowSec,
        maxRecords: CONVERSATION_MAX_RECORDS,
        otherEntityWindowSec: Math.min(
            windowSec,
            CONVERSATION_OTHER_ENTITY_GAP_SEC,
        ),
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

/**
 * Кандидаты из хранилища → кандидаты цепочки записей по времени. Записи без
 * сущности CRM в цепочку не берутся: склеивать их не с чем сверять.
 */
export function toChainCandidates(
    candidates: readonly TranscriptionConversationCandidate[],
): ConversationCandidate[] {
    const chain: ConversationCandidate[] = [];
    for (const candidate of candidates) {
        const entity = conversationEntityOf(
            candidate.entityType,
            candidate.entityId,
        );
        if (entity === null) continue;
        chain.push({
            transcriptionId: candidate.id,
            startedAt: candidate.callStartedAt,
            durationSec: candidate.durationSec,
            entity,
        });
    }

    return chain;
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
