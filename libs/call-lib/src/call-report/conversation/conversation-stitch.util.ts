/**
 * Склейка нескольких записей звонка в один разговор.
 *
 * Ось склеенного разговора — записи одна за другой: реальная пауза между
 * звонками в ось НЕ входит, а попадает в строку-разделитель между записями.
 * Если у каждой записи есть сегменты, склейка сдвигает их на начало записи
 * на общей оси, и метки времени второй записи продолжают ось первой. Если
 * хотя бы у одной записи сегментов нет — только текст через разделители, а
 * сегментов у разговора нет (null), как у распознавателя без таймкодов.
 *
 * Чистые функции: без DI, Bitrix и Prisma.
 */
import {
    renderTranscriptWithTimecodes,
    type TranscriptSegment,
} from '../../transcription/types/transcript-segment.types';
import type {
    ConversationRecordPlacement,
    ConversationRecordSource,
    StitchedConversation,
} from './conversation.types';
import {
    conversationGapSec,
    roundConversationSec,
} from './conversation-gap.util';
import { buildConversationSeparator } from './conversation-separator.util';

/** Запись, у которой сегменты есть и их не пусто. */
type TimedRecord = ConversationRecordSource & { segments: TranscriptSegment[] };

const hasSegments = (record: ConversationRecordSource): record is TimedRecord =>
    record.segments !== null && record.segments.length > 0;

/**
 * Длительность записи при склейке: по телефонии, если это положительное
 * число; иначе конец последнего сегмента; иначе 0.
 */
function recordDurationSec(record: ConversationRecordSource): number {
    const telephony = record.durationSec;
    if (telephony !== null && Number.isFinite(telephony) && telephony > 0) {
        return roundConversationSec(telephony);
    }
    const segments = record.segments ?? [];
    const last = segments[segments.length - 1];
    if (last !== undefined && Number.isFinite(last.endSec)) {
        return roundConversationSec(Math.max(0, last.endSec));
    }

    return 0;
}

/** Пауза между соседними записями по времени звонков; не меньше 0, нет даты — null. */
function placementGapSec(
    previous: ConversationRecordSource,
    previousDurationSec: number,
    next: ConversationRecordSource,
): number | null {
    const gap = conversationGapSec(
        previous.startedAt,
        previousDurationSec,
        next.startedAt,
    );

    return gap === null ? null : Math.max(0, gap);
}

/** Место каждой записи на общей оси. */
function placeRecords(
    records: readonly ConversationRecordSource[],
): ConversationRecordPlacement[] {
    const placements: ConversationRecordPlacement[] = [];
    let offsetSec = 0;
    for (const [index, record] of records.entries()) {
        const durationSec = recordDurationSec(record);
        const previous = index > 0 ? records[index - 1] : null;
        placements.push({
            order: index + 1,
            transcriptionId: record.transcriptionId,
            activityId: record.activityId,
            offsetSec: roundConversationSec(offsetSec),
            durationSec,
            gapSec:
                previous === null
                    ? null
                    : placementGapSec(
                          previous,
                          placements[index - 1].durationSec,
                          record,
                      ),
        });
        offsetSec += durationSec;
    }

    return placements;
}

/** Сегменты записи на общей оси: сдвиг на начало записи, сотые секунды. */
function shiftSegments(
    segments: readonly TranscriptSegment[],
    offsetSec: number,
): TranscriptSegment[] {
    return segments.map(segment => ({
        ...segment,
        startSec: roundConversationSec(segment.startSec + offsetSec),
        endSec: roundConversationSec(segment.endSec + offsetSec),
    }));
}

/** Тексты записей через строки-разделители (по паузе перед каждой следующей). */
function joinWithSeparators(
    parts: readonly string[],
    placements: readonly ConversationRecordPlacement[],
): string {
    return parts
        .map((part, index) =>
            index === 0
                ? part
                : `${buildConversationSeparator(placements[index].gapSec)}\n${part}`,
        )
        .join('\n');
}

/**
 * Записи разговора (уже в порядке разговора) → склеенная расшифровка.
 * Пустой вход — RangeError: склеивать нечего.
 */
export function stitchConversation(
    records: readonly ConversationRecordSource[],
): StitchedConversation {
    if (records.length === 0) {
        throw new RangeError('stitchConversation: нужна хотя бы одна запись');
    }
    const placements = placeRecords(records);
    const last = placements[placements.length - 1];
    const durationSec = roundConversationSec(last.offsetSec + last.durationSec);
    if (!records.every(hasSegments)) {
        return {
            text: joinWithSeparators(
                records.map(record => record.text),
                placements,
            ),
            segments: null,
            durationSec,
            records: placements,
        };
    }
    const shifted = records.map((record, index) =>
        shiftSegments(record.segments, placements[index].offsetSec),
    );

    return {
        text: joinWithSeparators(
            shifted.map(renderTranscriptWithTimecodes),
            placements,
        ),
        segments: shifted.flat(),
        durationSec,
        records: placements,
    };
}

/** Где в разговоре лежит секунда склеенной оси. */
export interface ConversationSecondLocation {
    order: number;
    transcriptionId: number;
    /** Секунда внутри самой записи (у записи на общей оси — с её начала). */
    secInRecord: number;
}

/**
 * Обратный пересчёт: секунда склеенной оси → запись и секунда внутри неё.
 * Запись — та, что началась не позже секунды (отрезок [offsetSec,
 * offsetSec + durationSec)); секунда за концом последней записи относится к
 * последней. Отрицательная секунда, не число и пустой список — null.
 */
export function locateConversationSecond(
    records: readonly ConversationRecordPlacement[],
    sec: number,
): ConversationSecondLocation | null {
    if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) {
        return null;
    }
    let found: ConversationRecordPlacement | null = null;
    for (const record of records) {
        const startsBefore = record.offsetSec <= sec;
        const laterThanFound =
            found === null ||
            record.offsetSec > found.offsetSec ||
            (record.offsetSec === found.offsetSec &&
                record.order > found.order);
        if (startsBefore && laterThanFound) found = record;
    }
    if (found === null) return null;

    return {
        order: found.order,
        transcriptionId: found.transcriptionId,
        secInRecord: roundConversationSec(sec - found.offsetSec),
    };
}
