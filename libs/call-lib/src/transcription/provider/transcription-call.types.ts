import type { CloudWhisperProvider } from '@lib/ai-presets';
import type { TranscriptSegment } from '../types/transcript-segment.types';
import type { TranscriptionProvider } from './transcription-provider.types';

/**
 * Вход и итог распознавания одного звонка маршрутизатором — отдельно от
 * роутера: их же берут исполнитель резки длинных звонков и потребители
 * (конвейер call-report) — без цикла импортов.
 */
export interface TranscribeCallInput {
    buffer: Buffer;
    fileName: string;
    domain: string;
    /** Длительность звонка в секундах (из voximplant) — основа маршрутизации. */
    durationSec?: number;
    /**
     * Ключ звонка (dedupKey конвейера): по нему замок, лимит отправок и
     * сохранённый номер операции стража Яндекса, прогресс кусков длинного
     * звонка в Redis. Нет — по хэшу записи.
     */
    callKey?: string;
    /**
     * Распознать заново: сохранённая операция Яндекса по этому звонку
     * забывается, запись отправляется снова (повторное распознавание из
     * админки). Без флага повторный запуск продолжает ждать прежнюю
     * операцию — так ретрай задания не оплачивает звонок дважды.
     */
    fresh?: boolean;
}

export interface TranscribeCallResult {
    text: string;
    provider: TranscriptionProvider;
    /** Сегменты с таймкодами (П6); null — провайдер их не дал. */
    segments: TranscriptSegment[] | null;
    /**
     * Какое облако ответило за Whisper (Groq, Cloud.ru); нет — свой сервер
     * или не Whisper. Длинный звонок кусками облако не помечает: там
     * провайдер — «больше всего секунд» среди кусков (chunked-route-runner).
     */
    whisperCloud?: CloudWhisperProvider;
}
