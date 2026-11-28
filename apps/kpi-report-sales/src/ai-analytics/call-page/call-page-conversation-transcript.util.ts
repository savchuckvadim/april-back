/**
 * Расшифровка и подсветки страницы разговора из нескольких записей.
 * Секунды реплик и подсветок остаются на ОБЩЕЙ оси разговора (по ним разбор
 * ссылается на место); к каждой добавляется номер записи и секунда внутри
 * записи — по ним фронт включает звук нужной записи. Чистые функции.
 */
import { locateConversationSecond, roundConversationSec } from '@lib/call-lib';
import type { CallPageConversationRecord } from './call-page-conversation.types';
import {
    buildCallPageTranscript,
    type CallPageTranscript,
} from './call-page-transcript.util';
import type {
    CallPageDialogTurnView,
    CallPageSegmentView,
} from './call-page.types';
import type { CallPageHighlightDto } from './dto/call-page-parts.dto';

/** Реплики одной записи с её номером и секундой внутри записи. */
function recordTurns(
    record: CallPageConversationRecord,
): CallPageSegmentView[] {
    const built = buildCallPageTranscript(
        { segments: record.segments, text: null },
        [],
    );
    if (!built.timed) return [];
    const { order, offsetSec } = record.placement;

    return built.segments.map(segment => ({
        ...segment,
        record: order,
        recordStartSec: roundConversationSec(
            Math.max(0, (segment.startSec ?? offsetSec) - offsetSec),
        ),
    }));
}

/**
 * Расшифровка разговора. У всех записей есть сегменты — реплики каждой
 * записи собираются отдельно (слова разных записей в одну реплику не
 * склеиваются) и идут подряд с общей нумерацией. У какой-то записи сегментов
 * нет — расшифровка без времени (диалог по ролям из разбора или абзацы
 * склеенного текста с разделителями), номеров записей у реплик нет.
 */
export function buildConversationTranscript(
    records: readonly CallPageConversationRecord[],
    text: string | null,
    dialog: readonly CallPageDialogTurnView[],
): CallPageTranscript {
    const timed = records.every(record => record.segments !== null)
        ? records.flatMap(recordTurns)
        : [];
    if (timed.length === 0) {
        return buildCallPageTranscript({ segments: null, text }, dialog);
    }

    return {
        segments: timed.map((segment, index) => ({ ...segment, index })),
        timed: true,
    };
}

/**
 * Подсветки с записью, в которой лежит их начало. Подсветка стоит на
 * реплике — номер записи берётся у неё; реплики не нашлось, но секунда
 * есть — по секунде общей оси. У расшифровки без номеров записей
 * подсветки остаются как есть.
 */
export function withHighlightPlaces(
    highlights: readonly CallPageHighlightDto[],
    segments: readonly CallPageSegmentView[],
    records: readonly CallPageConversationRecord[],
): CallPageHighlightDto[] {
    const placements = records.map(record => record.placement);

    return highlights.map(highlight => {
        const first = highlight.segmentIndexes[0];
        const segment = first === undefined ? undefined : segments[first];
        if (
            segment !== undefined &&
            segment.index === first &&
            segment.record !== undefined &&
            segment.recordStartSec !== undefined
        ) {
            return {
                ...highlight,
                record: segment.record,
                recordStartSec: segment.recordStartSec,
            };
        }
        const place =
            highlight.startSec === null
                ? null
                : locateConversationSecond(placements, highlight.startSec);

        return place === null
            ? highlight
            : {
                  ...highlight,
                  record: place.order,
                  recordStartSec: place.secInRecord,
              };
    });
}
