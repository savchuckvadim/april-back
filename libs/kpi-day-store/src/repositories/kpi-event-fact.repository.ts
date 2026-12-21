import { Injectable } from '@nestjs/common';
import { PrismaService } from '@lib/core/prisma';
import type { Prisma } from 'generated/prisma';
import {
    KPI_EVENT_FACT_TX_MAX_WAIT_MS,
    KPI_EVENT_FACT_TX_TIMEOUT_MS,
    KPI_EVENT_FACT_WRITE_CHUNK,
} from '../constants/kpi-day-store.const';
import { dbToIsoDay, isoDayToDb } from '../lib/kpi-db-date.util';
import { chunked } from '../lib/kpi-chunk.util';
import {
    planDayDiff,
    type KpiDayDiffPlan,
    type KpiDayStoredRow,
} from '../lib/kpi-day-diff.util';
import type {
    KpiDayWriteResult,
    KpiEventFactInput,
    KpiEventFactRecord,
} from '../types/kpi-event-fact.type';
import {
    fingerprintOf,
    RECORD_SELECT,
    STORED_SELECT,
    storedToWritten,
    toCreateRow,
    toRecord,
    toUpdateData,
    type KpiEventFactWritten,
} from './kpi-event-fact.rows';
import {
    changedDaysOf,
    readRows,
    storedWheres,
    uniqueByElement,
} from './kpi-event-fact.write-plan';

/** Выборка строк периода: портал, дни включительно, сотрудники. */
export interface KpiEventFactPeriodQuery {
    portalId: bigint;
    from: string;
    to: string;
    responsibleIds: readonly number[];
}

type TxClient = Prisma.TransactionClient;

/**
 * Строки хранилища — копия записей списка «ОП KPI» (kpi_event_facts).
 * Только Prisma, без Битрикса: что писать, решает загрузка дня.
 */
@Injectable()
export class KpiEventFactRepository {
    constructor(private readonly prisma: PrismaService) {}

    /**
     * Запись дня по разнице, одной транзакцией: взять лежащие строки дня и
     * строки прочитанных элементов (запись могла переехать с другого дня —
     * финалы пишутся upsert-ом вместе с датой), сравнить отпечатки, затем
     * удалить пропавшие строки дня, вставить новые, обновить изменившиеся
     * (переехавшие — тоже). Неизменённые не трогаются, их syncedAt не
     * меняется: повтор того же дня не пишет в базу ничего.
     */
    async replaceDay(
        portalId: bigint,
        day: string,
        facts: readonly KpiEventFactInput[],
        syncedAt: Date = new Date(),
    ): Promise<KpiDayWriteResult> {
        return this.writeDiff(portalId, facts, syncedAt, day);
    }

    /**
     * Запись дочитки по разнице (по portalId + elementId), без удаления
     * строк дня: каждая запись ложится в свой день события; неизменённые
     * не трогаются. Дни с изменённым составом строк — в `changedDays`.
     */
    async upsertFacts(
        portalId: bigint,
        facts: readonly KpiEventFactInput[],
        syncedAt: Date = new Date(),
    ): Promise<KpiDayWriteResult> {
        return this.writeDiff(portalId, facts, syncedAt, null);
    }

    /** Последний elementId портала в хранилище; строк нет — null. */
    async maxElementId(portalId: bigint): Promise<number | null> {
        const result = await this.prisma.kpiEventFact.aggregate({
            where: { portalId },
            _max: { elementId: true },
        });
        const max = result._max.elementId;
        return max === null ? null : Number(max);
    }

    /** Сколько строк дня лежит в хранилище. */
    async countDay(portalId: bigint, day: string): Promise<number> {
        return this.prisma.kpiEventFact.count({
            where: { portalId, eventDay: isoDayToDb(day) },
        });
    }

    /**
     * Одна транзакция: взять лежащие строки (дня, если он задан, и
     * прочитанных элементов), сравнить отпечатки, удалить пропавшие строки
     * дня, вставить новые, обновить изменившиеся.
     */
    private async writeDiff(
        portalId: bigint,
        facts: readonly KpiEventFactInput[],
        syncedAt: Date,
        day: string | null,
    ): Promise<KpiDayWriteResult> {
        const eventDay = day === null ? null : isoDayToDb(day);
        const { unique, duplicates } = uniqueByElement(facts);
        const read = readRows(unique);
        return this.prisma.$transaction(
            async tx => {
                const stored = await this.loadStored(
                    tx,
                    storedWheres(
                        portalId,
                        eventDay,
                        read.map(entry => entry.elementId),
                    ),
                    eventDay,
                );
                const plan = planDayDiff<KpiEventFactWritten>(read, stored);
                await this.applyPlan(tx, portalId, plan, syncedAt);
                return {
                    inserted: plan.insert.length,
                    updated: plan.update.length,
                    deleted: plan.deleteElementIds.length,
                    unchanged: plan.unchanged,
                    duplicates,
                    changedDays: changedDaysOf(plan, stored, day),
                };
            },
            {
                timeout: KPI_EVENT_FACT_TX_TIMEOUT_MS,
                maxWait: KPI_EVENT_FACT_TX_MAX_WAIT_MS,
            },
        );
    }

    /** Лежащие строки: ключ, отпечаток и «лежит в записываемом дне». */
    private async loadStored(
        tx: TxClient,
        wheres: readonly Prisma.KpiEventFactWhereInput[],
        eventDay: Date | null,
    ): Promise<KpiDayStoredRow[]> {
        const stored = new Map<bigint, KpiDayStoredRow>();
        for (const where of wheres) {
            const rows = await tx.kpiEventFact.findMany({
                where,
                select: STORED_SELECT,
            });
            for (const row of rows) {
                stored.set(row.elementId, {
                    elementId: row.elementId,
                    fingerprint: fingerprintOf(storedToWritten(row)),
                    inDay:
                        eventDay !== null &&
                        row.eventDay.getTime() === eventDay.getTime(),
                    day: dbToIsoDay(row.eventDay),
                });
            }
        }
        return [...stored.values()];
    }

    /** Удалить пропавшие, вставить новые, обновить изменившиеся — кусками. */
    private async applyPlan(
        tx: TxClient,
        portalId: bigint,
        plan: KpiDayDiffPlan<KpiEventFactWritten>,
        syncedAt: Date,
    ): Promise<void> {
        for (const ids of chunked(
            plan.deleteElementIds,
            KPI_EVENT_FACT_WRITE_CHUNK,
        )) {
            await tx.kpiEventFact.deleteMany({
                where: { portalId, elementId: { in: ids } },
            });
        }
        for (const rows of chunked(plan.insert, KPI_EVENT_FACT_WRITE_CHUNK)) {
            await tx.kpiEventFact.createMany({
                data: rows.map(row => toCreateRow(portalId, row, syncedAt)),
            });
        }
        for (const row of plan.update) {
            await tx.kpiEventFact.update({
                where: {
                    portalId_elementId: { portalId, elementId: row.elementId },
                },
                data: toUpdateData(row, syncedAt),
            });
        }
    }

    /**
     * Признаки уже лежащих строк — точечно, после правки записи в Битриксе
     * («Изменить признаки», event-sales): отчёт из хранилища видит правку
     * сразу, не дожидаясь дочитки. Строки ещё нет — 0, её возьмёт дочитка.
     * Остальные поля не трогаются: правка меняет только признаки.
     */
    async updateTags(
        portalId: bigint,
        elementIds: readonly number[],
        tags: readonly string[],
        syncedAt: Date,
    ): Promise<number> {
        if (!elementIds.length) return 0;
        const { count } = await this.prisma.kpiEventFact.updateMany({
            where: {
                portalId,
                elementId: { in: elementIds.map(id => BigInt(id)) },
            },
            data: { tags: [...tags], syncedAt },
        });
        return count;
    }

    /** Строки по дню события внутри периода — у выбранных сотрудников. */
    async findByEventDays(
        query: KpiEventFactPeriodQuery,
    ): Promise<KpiEventFactRecord[]> {
        if (!query.responsibleIds.length) return [];
        const rows = await this.prisma.kpiEventFact.findMany({
            where: {
                portalId: query.portalId,
                eventDay: {
                    gte: isoDayToDb(query.from),
                    lte: isoDayToDb(query.to),
                },
                responsibleId: { in: [...query.responsibleIds] },
            },
            select: RECORD_SELECT,
        });
        return rows.map(toRecord);
    }

    /**
     * Ответственные строк по дню события внутри периода (без повторов, по
     * возрастанию): кто работал в эти дни, в т. ч. уволенные и переведённые
     * из отделов продаж (строки «дата × менеджер» Google-таблицы).
     */
    async responsibleIdsOfDays(
        portalId: bigint,
        from: string,
        to: string,
    ): Promise<number[]> {
        const rows = await this.prisma.kpiEventFact.findMany({
            where: {
                portalId,
                eventDay: { gte: isoDayToDb(from), lte: isoDayToDb(to) },
                responsibleId: { not: null },
            },
            select: { responsibleId: true },
            distinct: ['responsibleId'],
            orderBy: { responsibleId: 'asc' },
        });
        return rows.flatMap(row =>
            row.responsibleId === null ? [] : [row.responsibleId],
        );
    }

    /**
     * Строки по дню следующей коммуникации внутри периода с нужными
     * действиями («К исполнению»: план и перенос) — дата самой записи
     * не учитывается.
     */
    async findByPlanDays(
        query: KpiEventFactPeriodQuery,
        actionCodes: readonly string[],
    ): Promise<KpiEventFactRecord[]> {
        if (!query.responsibleIds.length || !actionCodes.length) return [];
        const rows = await this.prisma.kpiEventFact.findMany({
            where: {
                portalId: query.portalId,
                planDay: {
                    gte: isoDayToDb(query.from),
                    lte: isoDayToDb(query.to),
                },
                responsibleId: { in: [...query.responsibleIds] },
                eventAction: { in: [...actionCodes] },
            },
            select: RECORD_SELECT,
        });
        return rows.map(toRecord);
    }
}
