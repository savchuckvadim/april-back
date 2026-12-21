import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '@lib/core/prisma';
import type { Prisma } from 'generated/prisma';
import {
    KPI_CALL_FACT_WRITE_CHUNK,
    KPI_EVENT_FACT_TX_MAX_WAIT_MS,
    KPI_EVENT_FACT_TX_TIMEOUT_MS,
} from '../constants/kpi-day-store.const';
import { chunked } from '../lib/kpi-chunk.util';
import { dbToIsoDay, isoDayToDb } from '../lib/kpi-db-date.util';
import {
    emptyKpiCallCounts,
    KPI_CALL_COUNT_FIELDS,
    type KpiCallCounts,
    type KpiCallHourInput,
    type KpiCallHourMark,
    type KpiCallPeriodQuery,
} from '../types/kpi-call-fact.type';

type TxClient = Prisma.TransactionClient;

/** Суммы всех счётчиков — для groupBy. */
const SUM_ALL = Object.fromEntries(
    KPI_CALL_COUNT_FIELDS.map(field => [field, true]),
) as Record<keyof KpiCallCounts, true>;

/** Строка часа целиком: день, час, сотрудник и все счётчики. */
const HOUR_SELECT = {
    day: true,
    hour: true,
    userId: true,
    ...SUM_ALL,
} as const satisfies Prisma.KpiCallFactSelect;

/** Строка часа → строка createMany (единственное место генерации id). */
function toCreateRow(
    portalId: bigint,
    row: KpiCallHourInput,
    syncedAt: Date,
): Prisma.KpiCallFactCreateManyInput {
    return {
        id: randomUUID(),
        portalId,
        day: isoDayToDb(row.day),
        hour: row.hour,
        userId: row.userId,
        callsAll: row.callsAll,
        calls30: row.calls30,
        calls60: row.calls60,
        calls180: row.calls180,
        calls300: row.calls300,
        calls600: row.calls600,
        secondsIn: row.secondsIn,
        secondsOut: row.secondsOut,
        callsAnswered: row.callsAnswered,
        callsIn: row.callsIn,
        callsOut: row.callsOut,
        secondsAll: row.secondsAll,
        syncedAt,
    };
}

/** Строка не раньше отметки (день, час). */
const isFrom = (row: KpiCallHourInput, mark: KpiCallHourMark): boolean =>
    row.day > mark.day || (row.day === mark.day && row.hour >= mark.hour);

/**
 * Телефония по часам (kpi_call_facts): строки агрегированы — «день × час ×
 * сотрудник», поэтому день и часы пишутся заменой (удалить и вставить
 * одной транзакцией): ловятся и новые звонки, и пропавшие. Только Prisma.
 */
@Injectable()
export class KpiCallFactRepository {
    constructor(private readonly prisma: PrismaService) {}

    /** Заменить строки дня портала; вернуть число строк. */
    async replaceDay(
        portalId: bigint,
        day: string,
        rows: readonly KpiCallHourInput[],
        syncedAt: Date = new Date(),
    ): Promise<number> {
        const own = rows.filter(row => row.day === day);
        await this.inTransaction(async tx => {
            await tx.kpiCallFact.deleteMany({
                where: { portalId, day: isoDayToDb(day) },
            });
            await this.insert(tx, portalId, own, syncedAt);
        });
        return own.length;
    }

    /**
     * Заменить часы с отметки (день и час включительно) и всё позже —
     * дочитка пересчитывает эти часы целиком. Строки раньше отметки
     * отбрасываются. Вернуть дни, где лежали или легли строки.
     */
    async replaceFromHour(
        portalId: bigint,
        mark: KpiCallHourMark,
        rows: readonly KpiCallHourInput[],
        syncedAt: Date = new Date(),
    ): Promise<string[]> {
        const own = rows.filter(row => isFrom(row, mark));
        const markDay = isoDayToDb(mark.day);
        const where: Prisma.KpiCallFactWhereInput = {
            portalId,
            OR: [
                { day: markDay, hour: { gte: mark.hour } },
                { day: { gt: markDay } },
            ],
        };
        const days = await this.inTransaction(async tx => {
            const stored = await tx.kpiCallFact.findMany({
                where,
                select: { day: true },
                distinct: ['day'],
            });
            await tx.kpiCallFact.deleteMany({ where });
            await this.insert(tx, portalId, own, syncedAt);
            return stored.map(row => dbToIsoDay(row.day));
        });
        return [...new Set([...days, ...own.map(row => row.day)])].sort();
    }

    /**
     * Звонков по часам с отметки (день и час включительно) и дальше —
     * ключ `YYYY-MM-DD|час`; защита дочитки от уменьшения прошедших часов.
     */
    async hourCallTotals(
        portalId: bigint,
        mark: KpiCallHourMark,
    ): Promise<Map<string, number>> {
        const markDay = isoDayToDb(mark.day);
        const groups = await this.prisma.kpiCallFact.groupBy({
            by: ['day', 'hour'],
            where: {
                portalId,
                OR: [
                    { day: markDay, hour: { gte: mark.hour } },
                    { day: { gt: markDay } },
                ],
            },
            _sum: { callsAll: true },
        });
        return new Map(
            groups.map(group => [
                `${dbToIsoDay(group.day)}|${group.hour}`,
                group._sum.callsAll ?? 0,
            ]),
        );
    }

    /** Суммы счётчиков периода по сотрудникам (нет строк — нет ключа). */
    async sumByUsers(
        query: KpiCallPeriodQuery,
    ): Promise<Map<number, KpiCallCounts>> {
        const result = new Map<number, KpiCallCounts>();
        if (!query.userIds.length) return result;
        const groups = await this.prisma.kpiCallFact.groupBy({
            by: ['userId'],
            where: {
                portalId: query.portalId,
                day: {
                    gte: isoDayToDb(query.from),
                    lte: isoDayToDb(query.to),
                },
                userId: { in: [...query.userIds] },
            },
            _sum: SUM_ALL,
        });
        for (const group of groups) {
            const counts = emptyKpiCallCounts();
            for (const field of KPI_CALL_COUNT_FIELDS) {
                counts[field] = group._sum[field] ?? 0;
            }
            result.set(group.userId, counts);
        }
        return result;
    }

    /** Сотрудники со звонками в дни [from..to] (без повторов, по возрастанию). */
    async userIdsOfDays(
        portalId: bigint,
        from: string,
        to: string,
    ): Promise<number[]> {
        const rows = await this.prisma.kpiCallFact.findMany({
            where: {
                portalId,
                day: { gte: isoDayToDb(from), lte: isoDayToDb(to) },
            },
            select: { userId: true },
            distinct: ['userId'],
            orderBy: { userId: 'asc' },
        });
        return rows.map(row => row.userId);
    }

    /**
     * Строки часов дня портала по всем сотрудникам (дайджест дня) — по
     * часу и сотруднику; строк нет — пусто.
     */
    async findDayHours(
        portalId: bigint,
        day: string,
    ): Promise<KpiCallHourInput[]> {
        const rows = await this.prisma.kpiCallFact.findMany({
            where: { portalId, day: isoDayToDb(day) },
            select: HOUR_SELECT,
            orderBy: [{ hour: 'asc' }, { userId: 'asc' }],
        });
        return rows.map(row => ({ ...row, day: dbToIsoDay(row.day) }));
    }

    /** Звонков за день портала (сумма callsAll) — число строк состояния дня. */
    async countDayCalls(portalId: bigint, day: string): Promise<number> {
        const total = await this.prisma.kpiCallFact.aggregate({
            where: { portalId, day: isoDayToDb(day) },
            _sum: { callsAll: true },
        });
        return total._sum.callsAll ?? 0;
    }

    private async insert(
        tx: TxClient,
        portalId: bigint,
        rows: readonly KpiCallHourInput[],
        syncedAt: Date,
    ): Promise<void> {
        for (const chunk of chunked(rows, KPI_CALL_FACT_WRITE_CHUNK)) {
            await tx.kpiCallFact.createMany({
                data: chunk.map(row => toCreateRow(portalId, row, syncedAt)),
            });
        }
    }

    private inTransaction<T>(work: (tx: TxClient) => Promise<T>): Promise<T> {
        return this.prisma.$transaction(work, {
            timeout: KPI_EVENT_FACT_TX_TIMEOUT_MS,
            maxWait: KPI_EVENT_FACT_TX_MAX_WAIT_MS,
        });
    }
}
