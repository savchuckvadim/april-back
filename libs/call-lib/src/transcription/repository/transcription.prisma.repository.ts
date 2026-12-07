import { Injectable } from '@nestjs/common';
import {
    TRANSCRIPTION_PIPELINE_LITE_SELECT,
    TRANSCRIPTION_PIPELINE_STATE_SELECT,
    TranscriptionPipelineLiteRow,
    TranscriptionPipelineStateRow,
    TranscriptionRepository,
} from './transcription.repository';
import { PrismaService } from '@lib/core';
import { Prisma, Transcription } from 'generated/prisma';
import { TranscriptionBaseDto } from '../dto/transcription.store.dto';
import {
    conversationCandidateFindArgs,
    toConversationCandidate,
} from '../lib/conversation-candidate.mapper';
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

@Injectable()
export class TranscriptionPrismaRepository implements TranscriptionRepository {
    constructor(private readonly prisma: PrismaService) {}

    async create(
        transcription: TranscriptionBaseDto,
    ): Promise<Transcription | null> {
        return this.prisma.transcription.create({
            data: {
                user_name: transcription.userName,
                app: transcription.app,
                activity_id: transcription.activityId,
                file_id: transcription.fileId,
                in_comment: transcription.inComment,
                status: transcription.status,
                text: transcription.text,
                symbols_count: transcription.symbolsCount,
                price: transcription.price,
                duration: transcription.duration,
                domain: transcription.domain,
                user_id: transcription.userId,
                entity_type: transcription.entityType,
                entity_id: transcription.entityId,
                entity_name: transcription.entityName,
                department: transcription.department,
                user_result: transcription.userResult
                    ? (JSON.parse(
                          transcription.userResult,
                      ) as Prisma.InputJsonValue)
                    : Prisma.DbNull,
                provider: transcription.provider,
                created_at: new Date(),
                updated_at: new Date(),
            },
        });
    }
    async update(
        id: string,
        transcription: Partial<Transcription>,
    ): Promise<Transcription | null> {
        return this.prisma.transcription.update({
            where: { id: BigInt(id) },
            data: {
                ...transcription,
                segments: toJsonColumn(transcription.segments),
                user_result: transcription.user_result
                    ? (JSON.parse(
                          transcription.user_result as string,
                      ) as Prisma.InputJsonValue)
                    : Prisma.DbNull,
                updated_at: new Date(),
            },
        });
    }
    async findById(id: string): Promise<Transcription | null> {
        return this.prisma.transcription.findUnique({
            where: { id: BigInt(id) },
        });
    }
    async findByDedupKey(dedupKey: string): Promise<Transcription | null> {
        return await this.prisma.transcription.findFirst({
            where: { dedup_key: dedupKey },
            orderBy: { created_at: 'desc' },
        });
    }

    async findMany(): Promise<Transcription[] | null> {
        return this.prisma.transcription.findMany();
    }
    async findByDomain(domain: string): Promise<Transcription[] | null> {
        return this.prisma.transcription.findMany({
            where: { domain },
        });
    }
    async findByDomainAndUser(
        domain: string,
        userId: string,
    ): Promise<Transcription[] | null> {
        return this.prisma.transcription.findMany({
            where: { domain, user_id: userId },
        });
    }
    async delete(id: string): Promise<boolean> {
        const result = await this.prisma.transcription.delete({
            where: { id: BigInt(id) },
        });
        return result !== null;
    }

    // --- Автоконвейер call-report (dedup_key) ---

    async upsertPipeline(
        input: TranscriptionPipelineUpsertInput,
    ): Promise<Transcription> {
        const now = new Date();
        const base = {
            status: 'processing',
            domain: input.domain,
            activity_id: input.activityId,
            entity_type: input.entityType,
            entity_id: input.entityId,
            app: input.app,
            updated_at: now,
        };
        // Опциональные телефонные метаданные: в update-ветке отсутствующие
        // поля НЕ перезаписываются (ручной перезапуск /call-report/analyze
        // без callId/даты не должен стирать данные voximplant из скана).
        const optional: Record<string, unknown> = {};
        if (input.callId !== undefined) optional.call_id = input.callId;
        if (input.callStartedAt !== undefined) {
            optional.call_started_at = input.callStartedAt;
        }
        if (input.userId !== undefined) optional.user_id = input.userId;
        if (input.durationSec !== undefined) {
            optional.duration = String(input.durationSec);
        }
        return this.prisma.transcription.upsert({
            where: { dedup_key: input.dedupKey },
            create: {
                dedup_key: input.dedupKey,
                created_at: now,
                call_id: input.callId ?? null,
                call_started_at: input.callStartedAt ?? null,
                user_id: input.userId ?? null,
                duration:
                    input.durationSec !== undefined
                        ? String(input.durationSec)
                        : null,
                ...base,
            },
            update: { ...base, ...optional },
        });
    }

    async updatePipeline(
        id: string,
        input: TranscriptionPipelineUpdateInput,
    ): Promise<Transcription> {
        const data: Prisma.TranscriptionUpdateInput = {
            status: input.status,
            updated_at: new Date(),
        };
        if (input.provider !== undefined) data.provider = input.provider;
        if (input.text !== undefined) data.text = input.text;
        if (input.segments !== undefined) {
            data.segments =
                input.segments === null
                    ? Prisma.DbNull
                    : (input.segments as unknown as Prisma.InputJsonValue);
        }
        if (input.symbolsCount !== undefined) {
            data.symbols_count = input.symbolsCount;
        }
        if (input.durationSec !== undefined) {
            data.duration = String(input.durationSec);
        }
        if (input.userId !== undefined) {
            data.user_id = input.userId;
        }
        return this.prisma.transcription.update({
            where: { id: BigInt(id) },
            data,
        });
    }

    async updateSegmentsIfUnchanged(
        id: string,
        segments: TranscriptSegment[],
        readUpdatedAt: Date | null,
    ): Promise<boolean> {
        const { count } = await this.prisma.transcription.updateMany({
            where: { id: BigInt(id), updated_at: readUpdatedAt },
            data: { segments: segments as unknown as Prisma.InputJsonValue },
        });
        return count > 0;
    }

    async findBusyDedupKeys(
        dedupKeys: string[],
        statuses: string[],
    ): Promise<string[]> {
        if (!dedupKeys.length) return [];
        const rows = await this.prisma.transcription.findMany({
            where: {
                dedup_key: { in: dedupKeys },
                status: { in: statuses },
            },
            select: { dedup_key: true },
        });
        return rows
            .map(row => row.dedup_key)
            .filter((key): key is string => key !== null);
    }

    /**
     * Бронь под обработку. Создаём строку 'queued'; если ключ уже есть —
     * перехватываем ТОЛЬКО упавшую строку (status='error'). Перехват по
     * любому статусу был бы опасен: гонка «скан прочитал busy, воркер
     * дописал done» откатила бы готовый разбор обратно в очередь.
     */
    async claimQueued(
        input: TranscriptionPipelineUpsertInput,
    ): Promise<boolean> {
        const now = new Date();
        const meta = {
            domain: input.domain,
            activity_id: input.activityId,
            entity_type: input.entityType ?? null,
            entity_id: input.entityId ?? null,
            app: input.app,
            call_id: input.callId ?? null,
            call_started_at: input.callStartedAt ?? null,
            user_id: input.userId ?? null,
            duration:
                input.durationSec !== undefined
                    ? String(input.durationSec)
                    : null,
        };
        try {
            await this.prisma.transcription.create({
                data: {
                    dedup_key: input.dedupKey,
                    status: 'queued',
                    created_at: now,
                    updated_at: now,
                    ...meta,
                },
            });
            return true;
        } catch (error) {
            // P2002 — уникальный dedup_key: строка уже существует.
            if (
                !(error instanceof Prisma.PrismaClientKnownRequestError) ||
                error.code !== 'P2002'
            ) {
                throw error;
            }
            const { count } = await this.prisma.transcription.updateMany({
                where: { dedup_key: input.dedupKey, status: 'error' },
                data: { status: 'queued', updated_at: now, ...meta },
            });
            return count > 0;
        }
    }

    async releaseQueued(dedupKey: string): Promise<boolean> {
        const { count } = await this.prisma.transcription.updateMany({
            where: { dedup_key: dedupKey, status: 'queued' },
            data: { status: 'error', updated_at: new Date() },
        });
        return count > 0;
    }

    async findStaleQueued(
        olderThan: Date,
    ): Promise<{ id: string; dedupKey: string }[]> {
        const rows = await this.prisma.transcription.findMany({
            where: {
                status: 'queued',
                dedup_key: { not: null },
                updated_at: { lt: olderThan },
            },
            select: { id: true, dedup_key: true },
        });
        return rows.map(row => ({
            id: String(row.id),
            dedupKey: String(row.dedup_key),
        }));
    }

    async markPipelineError(ids: string[]): Promise<number> {
        if (!ids.length) return 0;
        const { count } = await this.prisma.transcription.updateMany({
            where: { id: { in: ids.map(id => BigInt(id)) } },
            data: { status: 'error', updated_at: new Date() },
        });
        return count;
    }

    async reanimateStaleProcessing(olderThan: Date): Promise<number> {
        const result = await this.prisma.transcription.updateMany({
            where: {
                status: 'processing',
                dedup_key: { not: null },
                updated_at: { lt: olderThan },
            },
            data: { status: 'error', updated_at: new Date() },
        });
        return result.count;
    }

    async findDonePipeline(
        domain: string | undefined,
        take: number,
        beforeId?: string,
    ): Promise<Transcription[]> {
        return this.prisma.transcription.findMany({
            where: {
                status: 'done',
                dedup_key: { not: null },
                ...(domain ? { domain } : {}),
                ...(beforeId ? { id: { lt: BigInt(beforeId) } } : {}),
            },
            orderBy: { id: 'desc' },
            take,
        });
    }

    /**
     * История звонков той же CRM-сущности (для «паспорта звонка» глубокого
     * разбора): последние done-строки, новые первыми, без текущей.
     */
    async findRecentByEntity(
        domain: string,
        entityType: string,
        entityId: string,
        excludeId: string | null,
        take: number,
    ): Promise<Transcription[]> {
        return this.prisma.transcription.findMany({
            where: {
                status: 'done',
                domain,
                entity_type: entityType,
                entity_id: entityId,
                ...(excludeId ? { id: { not: BigInt(excludeId) } } : {}),
            },
            orderBy: { id: 'desc' },
            take,
        });
    }

    async findRecentByEntities(
        domain: string,
        entities: readonly TranscriptionEntityRef[],
        excludeId: string | null,
        take: number,
    ): Promise<Transcription[]> {
        if (!entities.length) return [];
        return this.prisma.transcription.findMany({
            where: {
                status: 'done',
                domain,
                OR: entities.map(entity => ({
                    entity_type: entity.entityType,
                    entity_id: entity.entityId,
                })),
                ...(excludeId ? { id: { not: BigInt(excludeId) } } : {}),
            },
            orderBy: { id: 'desc' },
            take,
        });
    }

    async findDonePipelineInPeriod(
        domain: string,
        from: Date,
        to: Date,
    ): Promise<Transcription[]> {
        return this.prisma.transcription.findMany({
            where: this.donePipelineInPeriodWhere(domain, from, to),
            orderBy: { call_started_at: 'asc' },
        });
    }

    async findDonePipelineInPeriodLite(
        domain: string,
        from: Date,
        to: Date,
    ): Promise<TranscriptionPipelineLiteRow[]> {
        return this.prisma.transcription.findMany({
            where: this.donePipelineInPeriodWhere(domain, from, to),
            select: TRANSCRIPTION_PIPELINE_LITE_SELECT,
            orderBy: { call_started_at: 'asc' },
        });
    }

    async findPipelineLiteByIds(
        domain: string,
        ids: readonly string[],
    ): Promise<TranscriptionPipelineLiteRow[]> {
        // Номер — десятичное целое: остальное в BigInt не превращаем.
        const numeric = ids.filter(id => /^\d{1,18}$/.test(id));
        if (numeric.length === 0) return [];
        return this.prisma.transcription.findMany({
            where: { domain, id: { in: numeric.map(id => BigInt(id)) } },
            select: TRANSCRIPTION_PIPELINE_LITE_SELECT,
        });
    }

    async findPipelineStatesByDedupKeys(
        dedupKeys: readonly string[],
    ): Promise<TranscriptionPipelineStateRow[]> {
        if (dedupKeys.length === 0) return [];
        return this.prisma.transcription.findMany({
            where: { dedup_key: { in: [...dedupKeys] } },
            select: TRANSCRIPTION_PIPELINE_STATE_SELECT,
        });
    }

    async findFirstDonePipelineAt(domain: string): Promise<Date | null> {
        const done = this.donePipelineWhere(domain);
        // MIN(COALESCE(call_started_at, created_at)) двумя агрегатами:
        // строки с временем звонка — по нему, без него — по created_at
        // (та же подмена, что в выборке за период).
        const [byCall, byCreated] = await Promise.all([
            this.prisma.transcription.aggregate({
                where: { ...done, call_started_at: { not: null } },
                _min: { call_started_at: true },
            }),
            this.prisma.transcription.aggregate({
                where: { ...done, call_started_at: null },
                _min: { created_at: true },
            }),
        ]);
        return earliestOf(
            byCall._min.call_started_at,
            byCreated._min.created_at,
        );
    }

    async findConversationCandidates(
        domain: string,
        query: TranscriptionConversationQuery,
    ): Promise<TranscriptionConversationCandidate[]> {
        const rows = await this.prisma.transcription.findMany(
            conversationCandidateFindArgs(domain, query),
        );

        return rows.map(toConversationCandidate);
    }

    /** Done-строки автоконвейера домена — общее условие выборок. */
    private donePipelineWhere(domain: string): Prisma.TranscriptionWhereInput {
        return { status: 'done', dedup_key: { not: null }, domain };
    }

    /** Done-строки автоконвейера домена за период — общий where выборок. */
    private donePipelineInPeriodWhere(
        domain: string,
        from: Date,
        to: Date,
    ): Prisma.TranscriptionWhereInput {
        return {
            ...this.donePipelineWhere(domain),
            // Период — по фактическому времени звонка; у части строк
            // call_started_at пуст (ручные POST /call-report/analyze без
            // callStartedAtIso) — для них fallback на created_at, иначе
            // такие звонки навсегда выпадали бы из отчётов.
            OR: [
                { call_started_at: { gte: from, lte: to } },
                {
                    call_started_at: null,
                    created_at: { gte: from, lte: to },
                },
            ],
        };
    }
}

/** Более ранний из двух моментов; оба null — null. */
function earliestOf(left: Date | null, right: Date | null): Date | null {
    if (left === null) return right;
    if (right === null) return left;
    return left.getTime() <= right.getTime() ? left : right;
}

/** JSON-колонка из значения строки: null → DbNull, undefined — не трогать. */
function toJsonColumn(
    value: Prisma.JsonValue | null | undefined,
): Prisma.InputJsonValue | typeof Prisma.DbNull | undefined {
    if (value === undefined) return undefined;
    return value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);
}
