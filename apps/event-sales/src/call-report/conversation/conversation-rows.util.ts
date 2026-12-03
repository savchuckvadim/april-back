import {
    conversationTimeMs,
    type TranscriptionConversationCandidate,
    type TranscriptionConversationQuery,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import type {
    ConversationCandidate,
    ConversationChainOptions,
} from './conversation-chain.util';
import { conversationEntityOf } from './conversation-entity.util';
import { CONVERSATION_MAX_RECORDS } from './conversation.const';
import { CONVERSATION_CANDIDATE_RADIUS_MS } from './conversation-service.const';
import type { ConversationSettings } from './conversation-settings.util';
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
 * Где искать соседей якоря: `entity` — только записи его сущности CRM (как до
 * перезвона из другой карточки), `manager` — записи менеджера любой сущности.
 */
export const CONVERSATION_SEARCH_SCOPES = ['entity', 'manager'] as const;
export type ConversationSearchScope =
    (typeof CONVERSATION_SEARCH_SCOPES)[number];

/**
 * Поиск, по которому строится применяемый (склеиваемый) результат: по всем
 * сущностям менеджера — только когда перезвон из другой карточки включён;
 * в теневом режиме и выключенном — по сущности якоря, одинаково.
 */
export const appliedSearchScopeOf = (
    otherEntityMode: ConversationSettings['otherEntityMode'],
): ConversationSearchScope => (otherEntityMode === 'on' ? 'manager' : 'entity');

/**
 * Запрос соседей якоря к хранилищу: `entity` — записи менеджера по сущности
 * якоря (запрос как до перезвона из другой карточки); `manager` — записи
 * менеджера любой сущности. У якоря нет менеджера, сущности или времени —
 * null.
 */
export function conversationQueryOf(
    anchor: TranscriptionPipelineView,
    scope: ConversationSearchScope,
): TranscriptionConversationQuery | null {
    const key = conversationKeyOf(anchor);
    const range = searchRangeOf(anchor.callStartedAt);
    if (key === null || range === null) return null;

    return {
        userId: key.userId,
        entity:
            scope === 'entity'
                ? { type: key.entityType, id: key.entityId }
                : null,
        ...range,
    };
}

/**
 * Параметры цепочки: окно одной сущности — из настройки, записей — не больше
 * CONVERSATION_MAX_RECORDS; окно разных сущностей — только при поиске по всем
 * сущностям менеджера (не шире окна склейки).
 */
export function conversationChainOptionsOf(
    settings: Pick<ConversationSettings, 'windowSec' | 'otherEntityWindowSec'>,
    scope: ConversationSearchScope,
): ConversationChainOptions {
    return {
        windowSec: settings.windowSec,
        maxRecords: CONVERSATION_MAX_RECORDS,
        otherEntityWindowSec:
            scope === 'entity'
                ? null
                : Math.min(settings.windowSec, settings.otherEntityWindowSec),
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
