import type { TranscriptSegment } from '../../../transcription/types/transcript-segment.types';
import type { ConversationRecordSource } from '../conversation.types';

/** Начало первого звонка в тестах склейки. */
export const T0 = new Date('2026-11-20T10:00:00.000Z');

/** Момент через `sec` секунд после начала первого звонка. */
export const at = (sec: number): Date => new Date(T0.getTime() + sec * 1000);

export const seg = (
    startSec: number,
    endSec: number,
    speaker: TranscriptSegment['speaker'],
    text: string,
): TranscriptSegment => ({ startSec, endSec, speaker, text });

/** Запись на входе склейки; по умолчанию без даты, длительности и сегментов. */
export const source = (
    transcriptionId: number,
    over: Partial<ConversationRecordSource> = {},
): ConversationRecordSource => ({
    transcriptionId,
    activityId: `act-${transcriptionId}`,
    startedAt: null,
    durationSec: null,
    segments: null,
    text: `текст записи ${transcriptionId}`,
    ...over,
});
