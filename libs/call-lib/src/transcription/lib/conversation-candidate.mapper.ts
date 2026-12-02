import type { Prisma, Transcription } from 'generated/prisma';
import {
    TRANSCRIPTION_CONVERSATION_CANDIDATES_LIMIT,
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
} as const satisfies Prisma.TranscriptionSelect;

/** Строка выборки — только колонки TRANSCRIPTION_CONVERSATION_CANDIDATE_SELECT. */
export type TranscriptionConversationCandidateRow = Pick<
    Transcription,
    keyof typeof TRANSCRIPTION_CONVERSATION_CANDIDATE_SELECT
>;

/** Аргументы одной выборки кандидатов: условия, колонки, порядок, предел. */
export interface ConversationCandidateFindArgs {
    where: Prisma.TranscriptionWhereInput;
    select: typeof TRANSCRIPTION_CONVERSATION_CANDIDATE_SELECT;
    orderBy: Prisma.TranscriptionOrderByWithRelationInput[];
    take: number;
}

/**
 * Две выборки кандидатов: готовые (done) строки домена и менеджера в отрезке
 * [from, to] — ближайшие к звонку-якорю до него (включая записи с тем же
 * временем, от поздних к ранним) и после него (от ранних к поздним), в каждой
 * не больше предела. Так плотный день менеджера не отрезает якорь и его
 * соседей от выборки.
 */
export function conversationCandidateFindArgs(
    domain: string,
    query: TranscriptionConversationQuery,
): [
    before: ConversationCandidateFindArgs,
    after: ConversationCandidateFindArgs,
] {
    const base: Prisma.TranscriptionWhereInput = {
        domain,
        status: 'done',
        user_id: query.userId,
    };

    return [
        {
            where: {
                ...base,
                call_started_at: { gte: query.from, lte: query.around },
            },
            select: TRANSCRIPTION_CONVERSATION_CANDIDATE_SELECT,
            orderBy: [{ call_started_at: 'desc' }, { id: 'desc' }],
            take: TRANSCRIPTION_CONVERSATION_CANDIDATES_LIMIT,
        },
        {
            where: {
                ...base,
                call_started_at: { gt: query.around, lte: query.to },
            },
            select: TRANSCRIPTION_CONVERSATION_CANDIDATE_SELECT,
            orderBy: [{ call_started_at: 'asc' }, { id: 'asc' }],
            take: TRANSCRIPTION_CONVERSATION_CANDIDATES_LIMIT,
        },
    ];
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
    };
}

/**
 * Обе выборки → кандидаты по порядку звонков: ранние пришли от поздних к
 * ранним — разворачиваются (копией, входные массивы не меняются).
 */
export function mergeConversationCandidates(
    before: readonly TranscriptionConversationCandidateRow[],
    after: readonly TranscriptionConversationCandidateRow[],
): TranscriptionConversationCandidate[] {
    return [...before].reverse().concat(after).map(toConversationCandidate);
}
