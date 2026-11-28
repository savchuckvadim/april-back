/**
 * Типы склейки нескольких записей звонка в один разговор.
 *
 * Запись разговора (record) — одна запись звонка, одна строка таблицы
 * `transcriptions`. Разговор (conversation) — несколько записей подряд:
 * связь оборвалась, менеджер перезвонил. Разбор такого разговора идёт по
 * склеенной расшифровке и хранится у ПОСЛЕДНЕЙ записи; более ранние записи
 * помечаются записью типа CONVERSATION_RECORD_TYPE в таблице `ais`.
 *
 * Чистые типы: без DI, Bitrix и Prisma.
 */
import type { TranscriptSegment } from '../../transcription/types/transcript-segment.types';

/** Запись на входе склейки (записи уже в порядке разговора). */
export interface ConversationRecordSource {
    transcriptionId: number;
    activityId: string | null;
    /** Когда звонок начался; null — дата неизвестна. */
    startedAt: Date | null;
    /** Длительность по телефонии, секунд; null — неизвестна. */
    durationSec: number | null;
    /** Сегменты расшифровки с таймкодами; null — у старой записи их нет. */
    segments: TranscriptSegment[] | null;
    /** Текст расшифровки целиком. */
    text: string;
}

/** Место записи в разговоре. */
export interface ConversationRecordPlacement {
    /** Порядковый номер записи в разговоре, с 1. */
    order: number;
    transcriptionId: number;
    activityId: string | null;
    /** С какой секунды склеенной оси начинается запись. */
    offsetSec: number;
    /** Длительность, взятая при склейке, секунд. */
    durationSec: number;
    /**
     * Сколько секунд прошло между концом предыдущей записи и началом этой
     * по времени звонков; у первой записи и при неизвестной дате — null.
     */
    gapSec: number | null;
}

/** Результат склейки. */
export interface StitchedConversation {
    /** Склеенная расшифровка с разделителями между записями. */
    text: string;
    /** Сегменты на общей оси; null, если хотя бы у одной записи сегментов нет. */
    segments: TranscriptSegment[] | null;
    /** Длина склеенной оси, секунд (сумма длительностей записей). */
    durationSec: number;
    records: ConversationRecordPlacement[];
}

/** Что хранится в `user_result.conversation` разбора главной (последней) записи. */
export interface ConversationBlock {
    records: ConversationRecordPlacement[];
}

/** Что хранится в `user_result` записи CONVERSATION_RECORD_TYPE у ранней записи. */
export interface ConversationRecordResult {
    /** Запись, у которой хранится разбор всего разговора. */
    mainTranscriptionId: number;
    /** Порядковый номер этой записи в разговоре, с 1. */
    order: number;
    /**
     * В карточку этой записи («AI-анализ звонков») уже записано, что звонок —
     * часть разговора. Признак идемпотентности: повтор не дублирует запись.
     */
    cardNoted?: true;
}
