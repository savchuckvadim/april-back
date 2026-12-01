import type { TranscriptSegment } from '../../transcription/types/transcript-segment.types';
import {
    evidenceIndexOf,
    locateQuote,
    type TranscriptAnchorIndex,
} from '../transcript-anchor';
import type { CheckpointResult } from './methodology-result.types';

/**
 * Время пунктов методики — по цитате в расшифровке, а не со слов модели:
 * модель путала секунды с метками «[мм:сс]» (01.12.2026: [05:41] → 5,
 * [11:33] → 1133 при звонке на 725 секунд). Цитата нашлась — начало первой
 * и конец последней найденной реплики (целые секунды, как метки, которые
 * видела модель); не нашлась, цитаты нет или расшифровка без времени —
 * времени нет. Пункты правил кода (без цитаты) не меняются.
 *
 * Сегменты — ровно те, что показывали модели: у разговора из нескольких
 * записей склеенные, на общей оси. Проверке вердиктов нужны и сами
 * найденные реплики (кто их сказал) — их отдаёт locateCheckpointTimes;
 * placeCheckpointTimes — то же время без реплик. Чистые функции.
 */

/** Поля пункта, от которых зависит его место в разговоре. */
export type CheckpointPlaceFields = Pick<
    CheckpointResult,
    'source' | 'quote' | 'startSec' | 'endSec'
>;

/** Пункт с временем по цитате и найденными репликами. */
export interface LocatedCheckpoint<T extends CheckpointPlaceFields> {
    checkpoint: T;
    /**
     * Позиции найденных реплик в `segments` по возрастанию; null — цитата
     * не нашлась, её нет или пункт правила кода.
     */
    positions: number[] | null;
}

/** Время и реплики одного пункта по цитате; пункт правила — как есть. */
export function locateCheckpointTime<T extends CheckpointPlaceFields>(
    checkpoint: T,
    index: TranscriptAnchorIndex | null,
): LocatedCheckpoint<T> {
    if (checkpoint.source === 'rule') return { checkpoint, positions: null };
    const location =
        index === null ? null : locateQuote(index, checkpoint.quote);
    if (location === null) {
        return {
            checkpoint: { ...checkpoint, startSec: null, endSec: null },
            positions: null,
        };
    }
    const startSec = Math.round(location.startSec);
    return {
        checkpoint: {
            ...checkpoint,
            startSec,
            endSec: Math.max(startSec, Math.round(location.endSec)),
        },
        positions: [...location.positions],
    };
}

/** Время одного пункта по цитате; пункт правила — как есть. */
export function placeCheckpointTime<T extends CheckpointPlaceFields>(
    checkpoint: T,
    index: TranscriptAnchorIndex | null,
): T {
    return locateCheckpointTime(checkpoint, index).checkpoint;
}

/** Время и найденные реплики пунктов методики по их цитатам. */
export function locateCheckpointTimes<T extends CheckpointPlaceFields>(
    checkpoints: readonly T[],
    segments: readonly TranscriptSegment[] | null | undefined,
): LocatedCheckpoint<T>[] {
    const index = evidenceIndexOf(segments);
    return checkpoints.map(checkpoint =>
        locateCheckpointTime(checkpoint, index),
    );
}

/** Время пунктов методики по их цитатам в репликах расшифровки. */
export function placeCheckpointTimes<T extends CheckpointPlaceFields>(
    checkpoints: readonly T[],
    segments: readonly TranscriptSegment[] | null | undefined,
): T[] {
    return locateCheckpointTimes(checkpoints, segments).map(
        located => located.checkpoint,
    );
}
