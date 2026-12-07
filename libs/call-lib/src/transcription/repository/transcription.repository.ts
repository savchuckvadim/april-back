import { Prisma, Transcription } from 'generated/prisma';
import { TranscriptionBaseDto } from '../dto/transcription.store.dto';
import type {
    TranscriptionConversationCandidate,
    TranscriptionConversationQuery,
} from '../types/transcription-conversation.types';
import {
    TranscriptionPipelineUpdateInput,
    TranscriptionPipelineUpsertInput,
} from '../types/transcription-pipeline.types';
import type { TranscriptSegment } from '../types/transcript-segment.types';
import type { TranscriptionEntityRef } from '../types/transcription-entity-ref.types';

/**
 * Колонки лёгкой выборки done-строк (без text и прочих LongText) — для
 * отчётов и AI-аналитики, где текст транскрипта не нужен.
 */
export const TRANSCRIPTION_PIPELINE_LITE_SELECT = {
    id: true,
    domain: true,
    call_started_at: true,
    duration: true,
    entity_type: true,
    entity_id: true,
    user_id: true,
    created_at: true,
} as const satisfies Prisma.TranscriptionSelect;

/** Строка лёгкой выборки — только колонки TRANSCRIPTION_PIPELINE_LITE_SELECT. */
export type TranscriptionPipelineLiteRow = Pick<
    Transcription,
    keyof typeof TRANSCRIPTION_PIPELINE_LITE_SELECT
>;

/**
 * Колонки состояния строки конвейера: дошёл ли звонок до расшифровки и чем
 * она закончилась. Без текста — выборка идёт на список звонков клиента.
 */
export const TRANSCRIPTION_PIPELINE_STATE_SELECT = {
    id: true,
    dedup_key: true,
    activity_id: true,
    status: true,
    call_started_at: true,
    duration: true,
    user_id: true,
    updated_at: true,
} as const satisfies Prisma.TranscriptionSelect;

/** Строка состояния — только колонки TRANSCRIPTION_PIPELINE_STATE_SELECT. */
export type TranscriptionPipelineStateRow = Pick<
    Transcription,
    keyof typeof TRANSCRIPTION_PIPELINE_STATE_SELECT
>;

export abstract class TranscriptionRepository {
    abstract create(
        transcription: TranscriptionBaseDto,
    ): Promise<Transcription | null>;
    abstract update(
        id: string,
        transcription: Partial<Transcription>,
    ): Promise<Transcription | null>;
    abstract findById(id: string): Promise<Transcription | null>;
    /** Строка конвейера по ключу дедупа «domain:activityId» (диагностика). */
    abstract findByDedupKey(dedupKey: string): Promise<Transcription | null>;
    abstract findMany(): Promise<Transcription[] | null>;
    abstract findByDomain(domain: string): Promise<Transcription[] | null>;
    abstract findByDomainAndUser(
        domain: string,
        userId: string,
    ): Promise<Transcription[] | null>;
    abstract delete(id: string): Promise<boolean>;

    // --- Автоконвейер call-report (dedup_key) ---

    /** Upsert по dedup_key: новая строка или возврат упавшей в processing. */
    abstract upsertPipeline(
        input: TranscriptionPipelineUpsertInput,
    ): Promise<Transcription>;

    /** Обновление результата обработки конвейером по id строки. */
    abstract updatePipeline(
        id: string,
        input: TranscriptionPipelineUpdateInput,
    ): Promise<Transcription>;

    /**
     * Только сегменты строки (подписи говорящих после разметки) и только если
     * строка не менялась с момента чтения: updated_at в базе равен
     * `readUpdatedAt`. Повторное распознавание двигает updated_at, а эта
     * запись — нет (статус, текст и updated_at не трогаются). false — строку
     * за это время переписали, сегменты не сохранены.
     */
    abstract updateSegmentsIfUnchanged(
        id: string,
        segments: TranscriptSegment[],
        readUpdatedAt: Date | null,
    ): Promise<boolean>;

    /** Какие из dedup-ключей уже заняты (status в списке). */
    abstract findBusyDedupKeys(
        dedupKeys: string[],
        statuses: string[],
    ): Promise<string[]>;

    /**
     * Бронь звонка сканером ДО постановки в очередь: строка со статусом
     * 'queued'. true — забронировали мы, false — звонок уже занят кем-то
     * (queued/processing/done) и ставить его повторно не нужно.
     */
    abstract claimQueued(
        input: TranscriptionPipelineUpsertInput,
    ): Promise<boolean>;

    /** Снятие брони (постановка в очередь не удалась): queued → error. */
    abstract releaseQueued(dedupKey: string): Promise<boolean>;

    /** Реанимация зависших processing: status→error, возвращает число строк. */
    abstract reanimateStaleProcessing(olderThan: Date): Promise<number>;

    /**
     * Брони, висящие дольше порога: кандидаты на реанимацию. Решение
     * принимает вызывающий — только он знает, жив ли ещё джоб в очереди.
     */
    abstract findStaleQueued(
        olderThan: Date,
    ): Promise<{ id: string; dedupKey: string }[]>;

    /** Перевод перечисленных строк в error (снятие мёртвых броней). */
    abstract markPipelineError(ids: string[]): Promise<number>;

    /**
     * Готовые (done) строки автоконвейера для Agent API, новые первыми.
     * beforeId — keyset-курсор (id < beforeId) для постраничного обхода.
     */
    abstract findDonePipeline(
        domain: string | undefined,
        take: number,
        beforeId?: string,
    ): Promise<Transcription[]>;

    /**
     * Готовые (done) строки автоконвейера домена за период по времени
     * звонка (call_started_at ∈ [from, to]) — сырьё модуля отчётов
     * call-report-analytics. Прочие фильтры (менеджер, длительность,
     * тип звонка) применяются выше по строкам и ais-записям.
     */
    abstract findDonePipelineInPeriod(
        domain: string,
        from: Date,
        to: Date,
    ): Promise<Transcription[]>;

    /**
     * История звонков той же CRM-сущности (паспорт звонка глубокого
     * разбора): последние done-строки, новые первыми, без excludeId.
     */
    abstract findRecentByEntity(
        domain: string,
        entityType: string,
        entityId: string,
        excludeId: string | null,
        take: number,
    ): Promise<Transcription[]>;

    /**
     * То же по нескольким CRM-сущностям сразу (связка сделок клиента):
     * done-строки любой из пар (тип, id), новые первыми, без excludeId.
     */
    abstract findRecentByEntities(
        domain: string,
        entities: readonly TranscriptionEntityRef[],
        excludeId: string | null,
        take: number,
    ): Promise<Transcription[]>;

    /**
     * То же, что findDonePipelineInPeriod, но select только колонок
     * TRANSCRIPTION_PIPELINE_LITE_SELECT (без текста транскрипта) — для
     * лёгкой выборки AI-аналитики.
     */
    abstract findDonePipelineInPeriodLite(
        domain: string,
        from: Date,
        to: Date,
    ): Promise<TranscriptionPipelineLiteRow[]>;

    /**
     * Лёгкие строки портала по номерам расшифровок (без текста): чужие и
     * несуществующие номера просто не возвращаются.
     */
    abstract findPipelineLiteByIds(
        domain: string,
        ids: readonly string[],
    ): Promise<TranscriptionPipelineLiteRow[]>;

    /**
     * Состояние строк конвейера по ключам дедупа «domain:activityId» — в
     * любом статусе. Звонки, до которых конвейер не дошёл, не возвращаются.
     */
    abstract findPipelineStatesByDedupKeys(
        dedupKeys: readonly string[],
    ): Promise<TranscriptionPipelineStateRow[]>;

    /**
     * Момент самой ранней готовой (done) строки автоконвейера домена — по
     * тем же условиям и той же дате, что выборки за период: время звонка
     * (call_started_at), а без него — created_at. null — готовых строк нет.
     * С этого момента на портале идёт AI-разбор звонков.
     */
    abstract findFirstDonePipelineAt(domain: string): Promise<Date | null>;

    /**
     * Кандидаты в записи одного разговора (склейка записей): готовые (done)
     * строки того же домена и менеджера — одной сущности CRM или любой (тогда
     * сущность есть в строке) — со временем звонка в отрезке [from, to].
     * Лёгкие строки без текста и сегментов, по времени звонка, затем по
     * номеру; предел — TRANSCRIPTION_CONVERSATION_CANDIDATES_LIMIT для одной
     * сущности, TRANSCRIPTION_CONVERSATION_MANAGER_CANDIDATES_LIMIT для всех.
     */
    abstract findConversationCandidates(
        domain: string,
        query: TranscriptionConversationQuery,
    ): Promise<TranscriptionConversationCandidate[]>;
}
