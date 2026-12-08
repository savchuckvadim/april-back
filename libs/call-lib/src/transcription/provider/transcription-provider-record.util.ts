import type { TranscribeCallResult } from './transcription-call.types';

/** Разделитель провайдера и облака в `transcriptions.provider`. */
export const WHISPER_CLOUD_RECORD_SEPARATOR = ':';

/**
 * Как записать распознавателя в `transcriptions.provider` (08.12.2026).
 * Whisper, за который ответило облако, пишется с облаком —
 * `local-whisper:groq`, `local-whisper:cloudru`: расход на распознавание
 * отличает платный Cloud.ru от бесплатных. Свой сервер и остальные
 * распознаватели — код провайдера, как раньше. Коды маршрутов, готовности
 * и настроек портала (TranscriptionProvider) не меняются — это только
 * запись в базу.
 */
export function transcriptionProviderRecordOf(
    result: Pick<TranscribeCallResult, 'provider' | 'whisperCloud'>,
): string {
    return result.provider === 'local-whisper' && result.whisperCloud
        ? `${result.provider}${WHISPER_CLOUD_RECORD_SEPARATOR}${result.whisperCloud}`
        : result.provider;
}
