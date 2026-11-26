import type { Prisma, Transcription } from 'generated/prisma';
import type { TranscriptionConversationCandidate } from '../types/transcription-conversation.types';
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
} as const satisfies Prisma.TranscriptionSelect;

/** Строка выборки — только колонки TRANSCRIPTION_CONVERSATION_CANDIDATE_SELECT. */
export type TranscriptionConversationCandidateRow = Pick<
    Transcription,
    keyof typeof TRANSCRIPTION_CONVERSATION_CANDIDATE_SELECT
>;

/** Строка выборки → кандидат: номер и длительность приводятся к числам. */
export function toConversationCandidate(
    row: TranscriptionConversationCandidateRow,
): TranscriptionConversationCandidate {
    return {
        id: Number(row.id),
        activityId: row.activity_id,
        callStartedAt: row.call_started_at,
        durationSec: parseTranscriptionDurationSec(row.duration),
    };
}
