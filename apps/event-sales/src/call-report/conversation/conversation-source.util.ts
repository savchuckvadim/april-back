import {
    parseTranscriptionDurationSec,
    renderTranscriptWithTimecodes,
    stitchConversation,
    type ConversationRecordSource,
    type StitchedConversation,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import type { AnalysisSource } from './conversation-source.types';

/**
 * Источник разбора из строк расшифровок: одиночная запись (ровно то, что
 * конвейер делает сейчас) и склеенный разговор. Чистые функции: без DI,
 * Bitrix и Prisma.
 */

/**
 * Источник разбора одиночной записи. Текст — расшифровка с метками времени
 * `[мм:сс]`, а у записи без сегментов — просто текст (то же выражение, что в
 * конвейере разбора звонков); сегменты и длительность — как у самой записи.
 */
export function singleSourceOf(row: TranscriptionPipelineView): AnalysisSource {
    return {
        transcript:
            renderTranscriptWithTimecodes(row.segments ?? []) ||
            (row.text ?? ''),
        segments: row.segments ?? null,
        durationSec: parseTranscriptionDurationSec(row.durationSec),
        conversation: null,
    };
}

/** Запись на входе склейки — из полной строки расшифровки. */
export function recordSourceOf(
    row: TranscriptionPipelineView,
): ConversationRecordSource {
    return {
        transcriptionId: Number(row.id),
        activityId: row.activityId,
        startedAt: row.callStartedAt,
        durationSec: parseTranscriptionDurationSec(row.durationSec),
        segments: row.segments,
        text: row.text ?? '',
    };
}

/**
 * Источник разбора склеенного разговора. Длительность разговора, которую
 * склейка не смогла определить (нуль), — null: проверять секунды нечем.
 */
export function conversationSourceOf(
    stitched: StitchedConversation,
): AnalysisSource {
    return {
        transcript: stitched.text,
        segments: stitched.segments,
        durationSec: stitched.durationSec > 0 ? stitched.durationSec : null,
        conversation: stitched,
    };
}

/**
 * Пауза между концом предыдущей записи и началом следующей, секунд, не
 * меньше нуля; дата одной из записей неизвестна — null. Длительность
 * считается так же, как при склейке.
 */
export function pairGapSec(
    previous: TranscriptionPipelineView,
    next: TranscriptionPipelineView,
): number | null {
    return stitchConversation([recordSourceOf(previous), recordSourceOf(next)])
        .records[1].gapSec;
}
