/**
 * Сборка того, что страница показывает: одна запись (как было) или
 * склеенный разговор из нескольких. Чистые функции: без DI, Bitrix и
 * Prisma.
 */
import {
    parseTranscriptionDurationSec,
    stitchConversation,
    type ConversationRecordPlacement,
    type ConversationRecordSource,
    type StitchedConversation,
    type TranscriptionPipelineView,
    type TranscriptSegment,
} from '@lib/call-lib';
import type {
    CallPageCallSource,
    CallPageConversationRecord,
} from './call-page-conversation.types';

/** Запись расшифровки готова — только такие записи годятся для склейки. */
const DONE_STATUS = 'done';

/** Есть ли у звонка дело с записью. */
const hasAudioOf = (activityId: string | null): boolean =>
    Number(activityId) > 0;

/** Одна запись звонка без склейки — ровно то, что страница показывала всегда. */
export function plainCallSource(
    row: TranscriptionPipelineView,
): CallPageCallSource {
    return {
        startedAt: row.callStartedAt,
        durationSec: row.durationSec,
        segments: row.segments,
        text: row.text,
        hasAudio: hasAudioOf(row.activityId),
    };
}

/** Запись годится для склейки: нашлась, того же портала и расшифрована. */
export function isConversationRow(
    row: TranscriptionPipelineView | null,
    domain: string,
): row is TranscriptionPipelineView {
    return row !== null && row.domain === domain && row.status === DONE_STATUS;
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
 * Сегменты склейки по записям: у склейки они одним списком подряд, поэтому
 * режем по числу сегментов каждой записи. Сегментов у склейки нет — у всех
 * записей null.
 */
function segmentsByRecord(
    stitched: StitchedConversation,
    sources: readonly ConversationRecordSource[],
): (readonly TranscriptSegment[] | null)[] {
    const all = stitched.segments;
    if (all === null) return sources.map(() => null);
    let from = 0;

    return sources.map(source => {
        const to = from + (source.segments?.length ?? 0);
        const part = all.slice(from, to);
        from = to;

        return part;
    });
}

/** Записи разговора для страницы: место на оси, время начала, звук, сегменты. */
function recordsOf(
    stitched: StitchedConversation,
    rows: readonly TranscriptionPipelineView[],
    sources: readonly ConversationRecordSource[],
): CallPageConversationRecord[] {
    const segments = segmentsByRecord(stitched, sources);

    return stitched.records.map(
        (placement: ConversationRecordPlacement, i) => ({
            placement,
            startedAt: rows[i].callStartedAt,
            hasAudio: hasAudioOf(rows[i].activityId),
            segments: segments[i],
        }),
    );
}

/**
 * Страница разговора из нескольких записей: сегменты, текст и длительность
 * всего разговора на общей оси, начало — первой записи, звук есть, если он
 * есть хотя бы у одной записи. Строки — в порядке разговора.
 */
export function conversationCallSource(
    rows: readonly TranscriptionPipelineView[],
    openedRecord: number | null,
): CallPageCallSource {
    const sources = rows.map(recordSourceOf);
    const stitched = stitchConversation(sources);
    const records = recordsOf(stitched, rows, sources);

    return {
        startedAt: rows[0].callStartedAt,
        durationSec: String(stitched.durationSec),
        segments: stitched.segments,
        text: stitched.text,
        hasAudio: records.some(record => record.hasAudio),
        conversation: { openedRecord, records },
    };
}
