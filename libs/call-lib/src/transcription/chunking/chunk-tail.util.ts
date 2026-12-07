/**
 * Потерянный хвост куска: как заметить, какой отрезок дораспознать и как
 * влить его сегменты в родительский кусок до склейки (chunk-stitch.util).
 * Константы и почему такие — chunk-tail.constants.
 *
 * Чистые функции: без DI и сети.
 */
import type { TranscriptSegment } from '../types/transcript-segment.types';
import { trimJointRepeat } from './chunk-joint.util';
import {
    TAIL_BACKOFF_SEC,
    TAIL_LOOKAHEAD_SEC,
    TAIL_LOSS_THRESHOLD_SEC,
} from './chunk-tail.constants';

/** Покрытие куска сегментами, секунд от начала куска. */
export interface TailLoss {
    /** До какой секунды куска есть сегменты с текстом. */
    coveredSec: number;
    /** Длина куска. */
    lengthSec: number;
    /** Непокрытый конец куска (0 — сегменты дошли до конца или дальше). */
    lostSec: number;
}

/** Отрезок записи, секунд от начала записи. */
export interface TailRange {
    fromSec: number;
    toSec: number;
}

/** Секунды с точностью до сотых — как у сегментов распознавателей. */
const round = (value: number): number => Math.round(value * 100) / 100;

const wordsOf = (text: string): string[] =>
    text.split(/\s+/).filter(word => word !== '');

/**
 * Сколько конца куска не покрыто сегментами. null — сегментов с текстом
 * нет (распознаватель не дал таймкодов или кусок пуст): мерить нечем.
 */
export function measureTailLoss(
    lengthSec: number,
    segments: readonly TranscriptSegment[] | null,
): TailLoss | null {
    const spoken = (segments ?? []).filter(
        segment => segment.text.trim() !== '',
    );
    if (spoken.length === 0) return null;
    const coveredSec = Math.max(...spoken.map(segment => segment.endSec));
    return {
        coveredSec: round(coveredSec),
        lengthSec: round(lengthSec),
        lostSec: round(Math.max(0, lengthSec - coveredSec)),
    };
}

/** Непокрытый конец длиннее порога — хвост потерян. */
export const isTailLost = (loss: TailLoss): boolean =>
    loss.lostSec > TAIL_LOSS_THRESHOLD_SEC;

/**
 * Что дораспознать: от «покрыто минус {@link TAIL_BACKOFF_SEC}» до конца
 * куска плюс {@link TAIL_LOOKAHEAD_SEC} из следующего, но не дальше конца
 * записи (у последнего куска запаса нет — его конец и есть конец записи).
 */
export function tailRange(
    chunk: TailRange,
    coveredSec: number,
    recordingEndSec: number,
): TailRange {
    const fromSec = Math.max(
        chunk.fromSec,
        chunk.fromSec + coveredSec - TAIL_BACKOFF_SEC,
    );
    const toSec = Math.min(chunk.toSec + TAIL_LOOKAHEAD_SEC, recordingEndSec);
    return { fromSec: round(fromSec), toSec: round(Math.max(fromSec, toSec)) };
}

/**
 * Сегменты дораспознанного хвоста → в сегменты родительского куска (время
 * от начала родителя). Хвост сдвигается на `offsetSec` (его начало от
 * начала родителя); сегменты целиком внутри покрытого родителем
 * отбрасываются, повтор на стыке убирает trimJointRepeat. Сегменты за
 * зоной родителя (запас из следующего куска) остаются — их отбросит склейка.
 */
export function mergeTailSegments(
    parent: readonly TranscriptSegment[],
    tail: readonly TranscriptSegment[],
    offsetSec: number,
    coveredSec: number,
): TranscriptSegment[] {
    const shifted = tail
        .map(segment => ({
            ...segment,
            startSec: round(segment.startSec + offsetSec),
            endSec: round(segment.endSec + offsetSec),
            text: segment.text.trim(),
        }))
        .filter(segment => segment.text !== '' && segment.endSec > coveredSec);
    if (shifted.length === 0) return [...parent];
    const joint = trimJointRepeat(parent, shifted, {
        bothTimed: true,
        overlapSec: Math.max(0, coveredSec - offsetSec),
    });
    return [...joint.left, ...joint.right];
}

/** Слов в сегментах — для журнала «получено N слов». */
export const countWords = (
    segments: readonly TranscriptSegment[] | null,
): number =>
    (segments ?? []).reduce(
        (sum, segment) => sum + wordsOf(segment.text).length,
        0,
    );

/** Остаток потери после дораспознавания; не больше порога — 0. */
export function residualLoss(
    lengthSec: number,
    segments: readonly TranscriptSegment[] | null,
): number {
    const loss = measureTailLoss(lengthSec, segments);
    if (!loss) return round(lengthSec);
    return isTailLost(loss) ? loss.lostSec : 0;
}
