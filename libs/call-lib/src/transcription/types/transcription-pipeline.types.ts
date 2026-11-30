/**
 * Типы автоконвейера AI-отчётности по звонкам (call-report).
 *
 * Автоконвейер — единственный писатель `dedup_key` ("{domain}:{activityId}"):
 * ручные транскрибации пишут NULL и не участвуют в дедупликации
 * (в БД легитимные дубликаты по (domain, activity_id) от повторных запусков).
 */

import type { TranscriptSegment } from './transcript-segment.types';

/**
 * Статусы строки транскрибации, используемые конвейером.
 *
 * Жизненный цикл: queued (звонок забронирован сканером и поставлен в
 * очередь) → processing (воркер начал транскрибацию) → done | error.
 *
 * 'queued' появился 23.08.2026: раньше строка создавалась только при
 * СТАРТЕ воркера, поэтому звонок, уже стоящий в очереди, дедупу был
 * невидим — следующий скан ставил его повторно, Bull молча игнорировал
 * дубль по jobId, а слот лимита прохода сгорал впустую.
 */
export const TRANSCRIPTION_PIPELINE_STATUSES = [
    'queued',
    'processing',
    'done',
    'error',
] as const;

export type TranscriptionPipelineStatus =
    (typeof TRANSCRIPTION_PIPELINE_STATUSES)[number];

/** Статусы, при которых звонок считается «занятым» и повторно не обрабатывается. */
export const TRANSCRIPTION_BUSY_STATUSES: TranscriptionPipelineStatus[] = [
    'queued',
    'processing',
    'done',
];

/** Единая конвенция entity_type для конвейера (см. call-report). */
export const CALL_REPORT_ENTITY_TYPE_DEAL = 'deal';
/** Звонок по лиду (активные продажи: до конвертации в сделку). */
export const CALL_REPORT_ENTITY_TYPE_LEAD = 'lead';
/**
 * Звонок из карточки компании, контакта или смарт-процесса, у которого не
 * нашлась сделка (30.11.2026: берём все звонки сотрудников ОП, сделку ищем
 * только для контекста). Разбор привязан к компании.
 */
export const CALL_REPORT_ENTITY_TYPE_COMPANY = 'company';
/** То же, когда у дела нет компании — разбор привязан к контакту. */
export const CALL_REPORT_ENTITY_TYPE_CONTACT = 'contact';
/**
 * У дела звонка нет ни сделки, ни лида, ни компании, ни контакта: сущности
 * нет. В строку расшифровки в этом случае пишется NULL.
 */
export const CALL_REPORT_ENTITY_TYPE_NONE = 'none';
export type CallReportEntityType =
    | typeof CALL_REPORT_ENTITY_TYPE_DEAL
    | typeof CALL_REPORT_ENTITY_TYPE_LEAD
    | typeof CALL_REPORT_ENTITY_TYPE_COMPANY
    | typeof CALL_REPORT_ENTITY_TYPE_CONTACT
    | typeof CALL_REPORT_ENTITY_TYPE_NONE;

/**
 * Сущности, у которых бывает карточка «AI-анализ звонков» и записи в
 * таймлайне: сделка и лид. У остальных (компания, контакт, «нет») их нет.
 */
export const isCardEntityType = (
    type: CallReportEntityType | undefined,
): boolean =>
    type === undefined ||
    type === CALL_REPORT_ENTITY_TYPE_DEAL ||
    type === CALL_REPORT_ENTITY_TYPE_LEAD;

/** Собирает ключ идемпотентности автоконвейера. */
export function buildDedupKey(
    domain: string,
    activityId: number | string,
): string {
    return `${domain}:${String(activityId)}`;
}

/**
 * Звонок уже распознан: строка done с непустым текстом. Повторный запуск
 * (ретрай задания, ручной /analyze) берёт сохранённый текст и не платит
 * за распознавание второй раз (19.11.2026).
 */
export function isTranscribedRow<
    T extends { status: string | null; text: string | null },
>(row: T | null | undefined): row is T & { text: string } {
    return row?.status === 'done' && Boolean(row.text?.trim());
}

/** Данные для upsert строки при старте обработки звонка конвейером. */
export interface TranscriptionPipelineUpsertInput {
    dedupKey: string;
    domain: string;
    activityId: string;
    callId?: string;
    callStartedAt?: Date;
    /** Нет сущности (звонок без сделки, лида, компании и контакта) — не задаётся. */
    entityType?: string;
    entityId?: string;
    userId?: string;
    durationSec?: number;
    app: string;
}

/** Данные завершения обработки (успех или ошибка). */
export interface TranscriptionPipelineUpdateInput {
    status: TranscriptionPipelineStatus;
    provider?: string;
    text?: string;
    symbolsCount?: string;
    durationSec?: number;
    /** Bitrix-id менеджера (ответственный сделки) — для фильтров отчётов. */
    userId?: string;
    /** Сегменты с таймкодами (П6); null — провайдер их не дал. */
    segments?: TranscriptSegment[] | null;
}

/** Представление строки транскрибации для конвейера и Agent API. */
export interface TranscriptionPipelineView {
    id: string;
    dedupKey: string | null;
    domain: string | null;
    activityId: string | null;
    callId: string | null;
    callStartedAt: Date | null;
    provider: string | null;
    status: string | null;
    text: string | null;
    /** Сегменты с таймкодами (П6); null — строка без сегментов. */
    segments: TranscriptSegment[] | null;
    durationSec: string | null;
    entityType: string | null;
    entityId: string | null;
    userId: string | null;
    createdAt: Date | null;
    updatedAt: Date | null;
}

/**
 * Состояние звонка в конвейере — для списка звонков клиента: расшифрован ли
 * звонок, в очереди он или упал. Без текста расшифровки.
 */
export interface TranscriptionPipelineStateView {
    id: string;
    activityId: string;
    status: string | null;
    callStartedAt: Date | null;
    durationSec: string | null;
    userId: string | null;
    updatedAt: Date | null;
}

/**
 * Лёгкое представление done-строки для отчётов и AI-аналитики: без текста
 * транскрипта (LongText) и служебных полей — выборка за большой период не
 * тянет мегабайты текста в память. Колонки — TRANSCRIPTION_PIPELINE_LITE_SELECT.
 */
export interface TranscriptionPipelineLiteView {
    id: string;
    domain: string | null;
    callStartedAt: Date | null;
    durationSec: string | null;
    entityType: string | null;
    entityId: string | null;
    userId: string | null;
    createdAt: Date | null;
}
