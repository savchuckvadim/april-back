import type { TranscriptSegment, TranscriptSpeaker } from '@lib/call-lib';
import {
    SPEAKER_LABEL_UNIT_LIMITS,
    SPEAKER_LABEL_UNIT_MAX_CHARS,
} from './speaker-labels.const';

/**
 * Фразы для разметки говорящих. Пословная расшифровка (Яндекс на длинных
 * звонках отдаёт сегмент на слово или на два-три слова) склеивается во
 * фразы: модель размечает фразу одной строкой, а подпись фразы получают все
 * её сегменты — запросов в разы меньше. Фразовые сегменты (VibeCode, Whisper,
 * обычный Яндекс) идут по одному. Правила склейки — SPEAKER_LABEL_UNIT_LIMITS.
 *
 * Чистые функции: без DI, Bitrix и Prisma.
 */

/** Фраза: сегменты [from, to) подряд, время первого и общий текст. */
export interface SpeakerLabelUnit {
    from: number;
    to: number;
    startSec: number;
    endSec: number;
    text: string;
}

/** Конец предложения — граница фразы. */
const SENTENCE_END = /[.?!…]["»)]*$/;

const wordCountOf = (text: string): number =>
    text.split(/\s+/).filter(word => word !== '').length;

/** Расшифровка пословная: в середине выборки сегмент не длиннее предела слов. */
export function isWordLevelTranscript(
    segments: readonly TranscriptSegment[],
): boolean {
    if (segments.length === 0) return false;
    const counts = segments
        .map(segment => wordCountOf(segment.text))
        .sort((left, right) => left - right);

    return (
        counts[Math.floor((counts.length - 1) / 2)] <=
        SPEAKER_LABEL_UNIT_LIMITS.wordLevelMedianMaxWords
    );
}

const unitOf = (
    segment: TranscriptSegment,
    index: number,
): SpeakerLabelUnit => ({
    from: index,
    to: index + 1,
    startSec: segment.startSec,
    endSec: segment.endSec,
    text: segment.text.trim(),
});

/**
 * Можно ли приклеить сегмент к фразе. Сегмент, начавшийся раньше конца
 * предыдущего (наложение речи — говорят двое сразу), начинает новую фразу.
 *
 * ОГРАНИЧЕНИЕ: у сегментов провайдеров нет канала (говорящего), поэтому две
 * стороны, разделённые короткой паузой (меньше maxPauseSec) без точки в
 * конце реплики, в пословной расшифровке склеиваются в одну фразу и
 * получают одну подпись. Порог «пословности» (медиана ≤ 2 слов) отсекает
 * фразовые расшифровки — у них склейки нет вовсе; сколько фраз и сегментов
 * осталось без подписи, пишется в журнал разметки — по нему ограничение
 * меряется на живых расшифровках до включения настройки.
 */
function canJoin(unit: SpeakerLabelUnit, segment: TranscriptSegment): boolean {
    const limits = SPEAKER_LABEL_UNIT_LIMITS;
    const gap = segment.startSec - unit.endSec;

    return (
        !SENTENCE_END.test(unit.text) &&
        gap >= 0 &&
        gap < limits.maxPauseSec &&
        wordCountOf(unit.text) + wordCountOf(segment.text) <= limits.maxWords &&
        Math.max(unit.endSec, segment.endSec) - unit.startSec <= limits.maxSec
    );
}

/** Сегменты → фразы по порядку; каждый сегмент — ровно в одной фразе. */
export function groupSpeakerLabelUnits(
    segments: readonly TranscriptSegment[],
): SpeakerLabelUnit[] {
    if (!isWordLevelTranscript(segments)) return segments.map(unitOf);
    const units: SpeakerLabelUnit[] = [];
    segments.forEach((segment, index) => {
        const current = units[units.length - 1];
        if (current !== undefined && canJoin(current, segment)) {
            current.to = index + 1;
            current.endSec = Math.max(current.endSec, segment.endSec);
            current.text = [current.text, segment.text.trim()]
                .filter(part => part.length > 0)
                .join(' ');
        } else {
            units.push(unitOf(segment, index));
        }
    });

    return units;
}

/** Фразу можно отдать модели: не длиннее SPEAKER_LABEL_UNIT_MAX_CHARS знаков. */
export const isLabelableUnit = (unit: SpeakerLabelUnit): boolean =>
    unit.text.length <= SPEAKER_LABEL_UNIT_MAX_CHARS;

/**
 * Подписи фраз → подпись на каждый сегмент: подпись фразы получают все её
 * сегменты; фраза без подписи (не отдана модели) — unknown.
 */
export function unitLabelsToSegments(
    segmentCount: number,
    units: readonly SpeakerLabelUnit[],
    labelOf: (unit: SpeakerLabelUnit) => TranscriptSpeaker | undefined,
): TranscriptSpeaker[] {
    const labels = Array.from(
        { length: segmentCount },
        (): TranscriptSpeaker => 'unknown',
    );
    for (const unit of units) {
        const label = labelOf(unit) ?? 'unknown';
        for (let index = unit.from; index < unit.to; index++) {
            labels[index] = label;
        }
    }

    return labels;
}
