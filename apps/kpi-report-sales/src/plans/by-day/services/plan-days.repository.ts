import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '@/core/prisma/prisma.service';
import { isoDayToDb } from '@lib/kpi-day-store/lib/kpi-db-date.util';
import type { PlanIndicatorCode } from '../../constants/plan-indicators.const';
import type {
    PlanDayRecord,
    PlanNormRecord,
    PlanOverrideRecord,
    PlanPeriodData,
} from '../domain/plan-days.types';
import type { PlanNormDraft } from '../domain/plan-legacy.util';
import {
    present,
    toDayRecord,
    toNormCreateData,
    toNormRecord,
    toOverrideRecord,
} from './plan-days.mapper';

/** Выборка данных расчёта: сотрудники, показатели, период включительно. */
export interface PlanPeriodSelection {
    userIds: readonly number[];
    codes: readonly PlanIndicatorCode[];
    from: string;
    to: string;
}

/** Запись дня сотрудника. */
export interface PlanDayWrite {
    userId: number;
    day: string;
    share: number;
    reason: string | null;
    comment: string | null;
    updatedBy: number | null;
}

/** Запись правки показателя на дату. */
export interface PlanOverrideWrite {
    userId: number;
    day: string;
    code: PlanIndicatorCode;
    value: number;
    comment: string | null;
    updatedBy: number | null;
}

/**
 * Нормы, дни сотрудников и правки на дату (kpi_plan_norms, kpi_plan_days,
 * kpi_plan_overrides). Только Prisma; правило «прошлое не замораживается»:
 * прошлый день правится обычной записью, аудит — updated_by / updated_at.
 */
@Injectable()
export class PlanDaysRepository {
    constructor(private readonly prisma: PrismaService) {}

    /** id портала по домену; нет портала — 404 с понятным текстом. */
    async requirePortalId(domain: string): Promise<bigint> {
        const portal = await this.prisma.portal.findFirst({
            where: { domain },
            select: { id: true },
        });
        if (!portal) {
            throw new NotFoundException(`Портал не найден по домену ${domain}`);
        }
        return portal.id;
    }

    /** Всё для расчёта периода: версии норм до конца периода, дни, правки. */
    async loadPeriod(
        portalId: bigint,
        selection: PlanPeriodSelection,
    ): Promise<PlanPeriodData> {
        const userIds = [...selection.userIds];
        const codes = [...selection.codes];
        const days = {
            gte: isoDayToDb(selection.from),
            lte: isoDayToDb(selection.to),
        };
        const [norms, dayRows, overrides] = await Promise.all([
            this.prisma.kpiPlanNorm.findMany({
                where: {
                    portalId,
                    indicatorCode: { in: codes },
                    OR: [{ userId: null }, { userId: { in: userIds } }],
                    validFrom: { lte: isoDayToDb(selection.to) },
                },
            }),
            this.prisma.kpiPlanDay.findMany({
                where: { portalId, userId: { in: userIds }, day: days },
            }),
            this.prisma.kpiPlanOverride.findMany({
                where: {
                    portalId,
                    userId: { in: userIds },
                    indicatorCode: { in: codes },
                    day: days,
                },
            }),
        ]);
        return {
            norms: present(norms.map(toNormRecord)),
            days: dayRows.map(toDayRecord),
            overrides: present(overrides.map(toOverrideRecord)),
        };
    }

    /** Все версии норм портала (история), по коду, адресату и дате начала. */
    async listNorms(portalId: bigint): Promise<PlanNormRecord[]> {
        const rows = await this.prisma.kpiPlanNorm.findMany({
            where: { portalId },
            orderBy: [
                { indicatorCode: 'asc' },
                { userId: 'asc' },
                { validFrom: 'asc' },
                { createdAt: 'asc' },
            ],
        });
        return present(rows.map(toNormRecord));
    }

    async findNorm(
        portalId: bigint,
        id: string,
    ): Promise<PlanNormRecord | null> {
        const row = await this.prisma.kpiPlanNorm.findFirst({
            where: { portalId, id },
        });
        return row ? toNormRecord(row) : null;
    }

    async countNorms(portalId: bigint): Promise<number> {
        return this.prisma.kpiPlanNorm.count({ where: { portalId } });
    }

    /** Сотрудники с личными нормами (ростер зеркала в поля). */
    async personalNormUserIds(portalId: bigint): Promise<number[]> {
        const rows = await this.prisma.kpiPlanNorm.findMany({
            where: { portalId, userId: { not: null } },
            select: { userId: true },
            distinct: ['userId'],
        });
        return present(rows.map(row => row.userId));
    }

    /**
     * Новые версии норм (старые остаются — история) одной транзакцией: все
     * или ни одной. Записанные читаются в той же транзакции и отдаются в
     * порядке черновиков; какой-то не записался или записался с чужим
     * кодом — откат всех.
     */
    async createNormVersions(
        portalId: bigint,
        drafts: readonly PlanNormDraft[],
        now: Date,
    ): Promise<PlanNormRecord[]> {
        const data = drafts.map(draft =>
            toNormCreateData(portalId, draft, now),
        );
        const ids = data.map(row => row.id);
        return this.prisma.$transaction(async tx => {
            await tx.kpiPlanNorm.createMany({ data });
            const rows = await tx.kpiPlanNorm.findMany({
                where: { portalId, id: { in: ids } },
            });
            const byId = new Map(rows.map(row => [row.id, row]));
            return ids.map(id => {
                const row = byId.get(id);
                const record = row ? toNormRecord(row) : null;
                if (!record) {
                    throw new Error(
                        `Норма ${id} не записана или записана с неизвестным кодом`,
                    );
                }
                return record;
            });
        });
    }

    /** Нормы переноса одной транзакцией; возвращает число записанных. */
    async createNorms(
        portalId: bigint,
        drafts: readonly PlanNormDraft[],
        now: Date,
    ): Promise<number> {
        if (!drafts.length) return 0;
        const { count } = await this.prisma.kpiPlanNorm.createMany({
            data: drafts.map(draft => toNormCreateData(portalId, draft, now)),
        });
        return count;
    }

    async deleteNorm(portalId: bigint, id: string): Promise<boolean> {
        const { count } = await this.prisma.kpiPlanNorm.deleteMany({
            where: { portalId, id },
        });
        return count > 0;
    }

    /** День сотрудника: создать или переписать (правка прошлого — обычная). */
    async upsertDay(
        portalId: bigint,
        write: PlanDayWrite,
        now: Date,
    ): Promise<PlanDayRecord> {
        const data = {
            share: write.share,
            reason: write.reason,
            comment: write.comment,
            updatedBy: write.updatedBy,
            updatedAt: now,
        };
        const row = await this.prisma.kpiPlanDay.upsert({
            where: {
                portalId_userId_day: {
                    portalId,
                    userId: write.userId,
                    day: isoDayToDb(write.day),
                },
            },
            create: {
                id: randomUUID(),
                portalId,
                userId: write.userId,
                day: isoDayToDb(write.day),
                createdAt: now,
                ...data,
            },
            update: data,
        });
        return toDayRecord(row);
    }

    /** Правка показателя на дату: создать или переписать. */
    async upsertOverride(
        portalId: bigint,
        write: PlanOverrideWrite,
        now: Date,
    ): Promise<PlanOverrideRecord> {
        const data = {
            value: write.value,
            comment: write.comment,
            updatedBy: write.updatedBy,
            updatedAt: now,
        };
        const row = await this.prisma.kpiPlanOverride.upsert({
            where: {
                portalId_userId_day_indicatorCode: {
                    portalId,
                    userId: write.userId,
                    day: isoDayToDb(write.day),
                    indicatorCode: write.code,
                },
            },
            create: {
                id: randomUUID(),
                portalId,
                userId: write.userId,
                day: isoDayToDb(write.day),
                indicatorCode: write.code,
                createdAt: now,
                ...data,
            },
            update: data,
        });
        const record = toOverrideRecord(row);
        if (!record) {
            throw new Error(`Правка ${row.id} записана с неизвестным кодом`);
        }
        return record;
    }

    /** Снять правку; не было — false. */
    async deleteOverride(
        portalId: bigint,
        userId: number,
        day: string,
        code: PlanIndicatorCode,
    ): Promise<boolean> {
        const { count } = await this.prisma.kpiPlanOverride.deleteMany({
            where: {
                portalId,
                userId,
                day: isoDayToDb(day),
                indicatorCode: code,
            },
        });
        return count > 0;
    }
}
