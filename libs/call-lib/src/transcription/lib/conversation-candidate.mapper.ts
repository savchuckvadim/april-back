import type { Prisma, Transcription } from 'generated/prisma';
import {
    TRANSCRIPTION_CONVERSATION_CANDIDATES_LIMIT,
    TRANSCRIPTION_CONVERSATION_MANAGER_CANDIDATES_LIMIT,
    type TranscriptionConversationCandidate,
    type TranscriptionConversationQuery,
} from '../types/transcription-conversation.types';
import { parseTranscriptionDurationSec } from './transcription-duration.util';

/**
 * Колонки лёгкой выборки кандидатов в записи одного разговора: без text и
 * segments (LongText и JSON) — по записи на кандидата тянуть мегабайты не нужно.
 */
export const TRANSCRIPTION_CONVERSATION_CANDIDATE_SELECT = {
    id: true,
    activity_id: true,
    call_started_at: true,
    duration: true,
    entity_type: true,
    entity_id: true,
    entity_name: true,
} as const satisfies Prisma.TranscriptionSelect;

/** Строка выборки — только колонки TRANSCRIPTION_CONVERSATION_CANDIDATE_SELECT. */
export type TranscriptionConversationCandidateRow = Pick<
    Transcription,
    keyof typeof TRANSCRIPTION_CONVERSATION_CANDIDATE_SELECT
>;

/** Аргументы выборки кандидатов: условия, колонки, порядок, предел. */
export interface ConversationCandidateFindArgs {
    where: Prisma.TranscriptionWhereInput;
    select: typeof TRANSCRIPTION_CONVERSATION_CANDIDATE_SELECT;
    orderBy: Prisma.TranscriptionOrderByWithRelationInput[];
    take: number;
}

/**
 * Одна выборка кандидатов: готовые (done) строки домена и менеджера со
 * временем звонка в [from, to], по времени звонка, затем по номеру. С
 * сущностью — только её строки и прежний предел (запрос как до перезвона из
 * другой карточки); без сущности — строки менеджера любой сущности и предел
 * побольше.
 */
export function conversationCandidateFindArgs(
    domain: string,
    query: TranscriptionConversationQuery,
): ConversationCandidateFindArgs {
    const { entity } = query;

    return {
        where: {
            domain,
            status: 'done',
            user_id: query.userId,
            ...(entity === null
                ? {}
                : { entity_type: entity.type, entity_id: entity.id }),
            call_started_at: { gte: query.from, lte: query.to },
        },
        select: TRANSCRIPTION_CONVERSATION_CANDIDATE_SELECT,
        orderBy: [{ call_started_at: 'asc' }, { id: 'asc' }],
        take:
            entity === null
                ? TRANSCRIPTION_CONVERSATION_MANAGER_CANDIDATES_LIMIT
                : TRANSCRIPTION_CONVERSATION_CANDIDATES_LIMIT,
    };
}

/** Строка выборки → кандидат: номер и длительность приводятся к числам. */
export function toConversationCandidate(
    row: TranscriptionConversationCandidateRow,
): TranscriptionConversationCandidate {
    return {
        id: Number(row.id),
        activityId: row.activity_id,
        callStartedAt: row.call_started_at,
        durationSec: parseTranscriptionDurationSec(row.duration),
        entityType: row.entity_type,
        entityId: row.entity_id,
        entityName: row.entity_name,
    };
}
