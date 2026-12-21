import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '@lib/core/prisma';
import { Prisma } from 'generated/prisma';
import {
    KPI_DAY_VALUE_WRITE_CHUNK,
    type KpiDayValueCode,
} from '../constants/kpi-day-value.const';
import { chunked } from '../lib/kpi-chunk.util';
import { dbToIsoDay, isoDayToDb } from '../lib/kpi-db-date.util';

/** Значения дня по сотрудникам: день → (сотрудник → число). */
export type KpiDayValuesByDay = Map<string, Map<number, number>>;

/**
 * Значения «день × сотрудник × код» (kpi_day_values) — снимки, которых нет
 * в записях и телефонии («Просрочено на конец дня»). Только Prisma: что
 * писать, решает снимок. Запись — upsert по (портал, день, сотрудник,
 * код): повтор снимка перезаписывает число, нули пишутся (0 ≠ «снимка не
 * было»). Даты строк ставятся руками — у колонок нет значений по
 * умолчанию; Decimal → number при чтении.
 */
@Injectable()
export class KpiDayValueRepository {
    constructor(private readonly prisma: PrismaService) {}

    /** Записать значения дня по сотрудникам; вернуть число строк. */
    async upsertDay(
        portalId: bigint,
        day: string,
        code: KpiDayValueCode,
        values: ReadonlyMap<number, number>,
        now: Date = new Date(),
    ): Promise<number> {
        const dbDay = isoDayToDb(day);
        const entries = [...values.entries()];
        for (const chunk of chunked(entries, KPI_DAY_VALUE_WRITE_CHUNK)) {
            await this.prisma.$transaction(
                chunk.map(([userId, value]) =>
                    this.prisma.kpiDayValue.upsert({
                        where: {
                            portalId_day_userId_code: {
                                portalId,
                                day: dbDay,
                                userId,
                                code,
                            },
                        },
                        create: {
                            id: randomUUID(),
                            createdAt: now,
                            updatedAt: now,
                            portalId,
                            day: dbDay,
                            userId,
                            code,
                            value: new Prisma.Decimal(value),
                        },
                        update: {
                            updatedAt: now,
                            value: new Prisma.Decimal(value),
                        },
                    }),
                ),
            );
        }
        return entries.length;
    }

    /** Есть ли у дня хоть одно значение кода (снимок снят). */
    async hasDay(
        portalId: bigint,
        day: string,
        code: KpiDayValueCode,
    ): Promise<boolean> {
        const row = await this.prisma.kpiDayValue.findFirst({
            where: { portalId, day: isoDayToDb(day), code },
            select: { id: true },
        });
        return row !== null;
    }

    /** Значения кода за дни [from..to] у сотрудников; нет строки — нет ключа. */
    async findRange(
        portalId: bigint,
        from: string,
        to: string,
        code: KpiDayValueCode,
        userIds: readonly number[],
    ): Promise<KpiDayValuesByDay> {
        const result: KpiDayValuesByDay = new Map();
        if (!userIds.length) return result;
        const rows = await this.prisma.kpiDayValue.findMany({
            where: {
                portalId,
                code,
                day: { gte: isoDayToDb(from), lte: isoDayToDb(to) },
                userId: { in: [...userIds] },
            },
            select: { day: true, userId: true, value: true },
        });
        for (const row of rows) {
            const day = dbToIsoDay(row.day);
            const byUser = result.get(day) ?? new Map<number, number>();
            byUser.set(row.userId, row.value.toNumber());
            result.set(day, byUser);
        }
        return result;
    }
}
