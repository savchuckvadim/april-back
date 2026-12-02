import type {
    StitchedConversation,
    TranscriptSegment,
    TranscriptionPipelineView,
} from '@lib/call-lib';
import type { StructuredLlmResponse } from '@lib/llm-gateway';

/**
 * Типы «источника разбора» звонка (склейка записей): из чего делается разбор —
 * одна запись или разговор из нескольких. Сервис ConversationSourceService
 * отдаёт их; к первичному разбору они подключены через
 * ConversationAnalysisService, повторные разборы — следующие задания.
 */

/** Из чего делается разбор: текст для модели, сегменты для сверки цитат, длительность. */
export interface AnalysisSource {
    /** Текст для модели: как сейчас у одиночной записи, либо склейка. */
    transcript: string;
    /** Сегменты для сверки цитат; null — меток времени нет. */
    segments: TranscriptSegment[] | null;
    /** Длительность для проверки секунд: записи или всего разговора; null — неизвестна. */
    durationSec: number | null;
    /** Записи разговора; null — одиночная запись. */
    conversation: StitchedConversation | null;
}

/** Найденный разговор из нескольких записей. */
export interface ConversationResolution {
    /** Записи разговора по порядку (полные строки). */
    rows: TranscriptionPipelineView[];
    /** Последняя запись — у неё хранится разбор. */
    mainId: number;
    /** Запись, по которой спрашивали, — последняя в разговоре. */
    anchorIsMain: boolean;
    /** Склейка: transcript, segments, durationSec, conversation. */
    source: AnalysisSource;
    /** Ответы модели с расходом (ответы из кэша сюда не входят). */
    completions: StructuredLlmResponse[];
}

/** Параметры восстановления разговора по сохранённому составу. */
export interface ConversationRestoreOptions {
    /**
     * Подписи говорящих у прочих записей разговора — после проверки их
     * пригодности, перед склейкой (по режиму и настройке портала). Задают
     * только пути, которые по источнику заново разбирают звонок; дописывание
     * карточек без модели — нет (записи как в базе).
     */
    prepareRow?: (
        row: TranscriptionPipelineView,
    ) => Promise<TranscriptionPipelineView>;
}
