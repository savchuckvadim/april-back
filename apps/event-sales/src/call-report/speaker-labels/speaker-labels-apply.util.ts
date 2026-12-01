import type { TranscriptSegment, TranscriptSpeaker } from '@lib/call-lib';

/**
 * Подписи говорящих на сегментах расшифровки. Сегмент, у которого сторона
 * уже известна (manager или client), не меняется: разметка только
 * заполняет пробелы. Подписи нет или она unknown — сегмент остаётся unknown.
 * Остальные поля сегмента не трогаются; исходный массив не меняется.
 *
 * Чистая функция: без DI, Bitrix и Prisma.
 */
export function applySpeakerLabels(
    segments: readonly TranscriptSegment[],
    labels: readonly TranscriptSpeaker[],
): TranscriptSegment[] {
    return segments.map((segment, index) =>
        segment.speaker !== 'unknown'
            ? segment
            : { ...segment, speaker: labels[index] ?? 'unknown' },
    );
}
