/**
 * Типы показа разговора из нескольких записей на странице звонка. Запись
 * разговора — одна запись звонка (строка расшифровки); разговор — несколько
 * записей подряд, разбор которого хранится у последней («главной»).
 * Только типы: без DI, Bitrix и Prisma.
 */
import type {
    ConversationRecordPlacement,
    TranscriptSegment,
} from '@lib/call-lib';
import type { CallPageCall } from './call-page-call.resolver';

/** Одна запись разговора на странице. */
export interface CallPageConversationRecord {
    /** Место записи на общей оси разговора (номер, смещение, пауза). */
    placement: ConversationRecordPlacement;
    /** Когда началась запись; null — время неизвестно. */
    startedAt: Date | null;
    /** Есть ли у записи дело с файлом звука. */
    hasAudio: boolean;
    /** Сегменты записи уже на общей оси; null — склейка без таймкодов. */
    segments: readonly TranscriptSegment[] | null;
}

/** Разговор из нескольких записей — то, что странице нужно сверх одной записи. */
export interface CallPageConversationSource {
    /** Порядковый номер ранней записи, по ссылке на которую пришли; иначе null. */
    openedRecord: number | null;
    records: readonly CallPageConversationRecord[];
}

/** Звонок как его показывает страница: одна запись или склеенный разговор. */
export interface CallPageCallSource {
    startedAt: Date | null;
    /** Длительность секундами строкой, как в строке расшифровки, или null. */
    durationSec: string | null;
    segments: readonly TranscriptSegment[] | null;
    text: string | null;
    /** Есть ли что слушать на странице. */
    hasAudio: boolean;
    /** Только у разговора из нескольких записей. */
    conversation?: CallPageConversationSource;
}

/** Что показывать по ссылке. */
export interface CallPageShown {
    /** Звонок, чей разбор показывается: главная запись разговора или та же запись. */
    call: CallPageCall;
    source: CallPageCallSource;
}

/** Куда ведёт ссылка: звонок для показа и открытая ранняя запись. */
export interface CallPageRoute {
    call: CallPageCall;
    /** Порядковый номер ранней записи, по чьей ссылке пришли; иначе null. */
    openedRecord: number | null;
}
