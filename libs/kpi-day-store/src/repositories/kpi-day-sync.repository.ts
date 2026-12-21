import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '@lib/core/prisma';
import type { KpiDaySync } from 'generated/prisma';
import {
    KPI_DAY_SYNC_ERROR_LIMIT,
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_SYNC_STATUS,
    type KpiDaySyncSource,
    type KpiDaySyncStatus,
} from '../constants/kpi-day-store.const';
import { dbToIsoDay, isoDayToDb } from '../lib/kpi-db-date.util';
import { enumerateIsoDays } from '../lib/kpi-day.util';
import type {
    KpiDayCheckResult,
    KpiDayEmptyReadMark,
    KpiDaySheetWriteMark,
    KpiDaySyncState,
    KpiDaySyncWrite,
} from '../types/kpi-day-sync.type';
import {
    mergeDayJson,
    parseCheckResult,
    parseEmptyReadMark,
    parseSheetWriteMark,
} from './kpi-day-sync.json';

export { parseCheckResult };

const SOURCES: readonly string[] = Object.values(KPI_DAY_SYNC_SOURCE);
const STATUSES: readonly string[] = Object.values(KPI_DAY_SYNC_STATUS);

const isSource = (value: string): value is KpiDaySyncSource =>
    SOURCES.includes(value);
const isStatus = (value: string): value is KpiDaySyncStatus =>
    STATUSES.includes(value);

function toState(row: KpiDaySync): KpiDaySyncState {
    const source = isSource(row.source)
        ? row.source
        : KPI_DAY_SYNC_SOURCE.events;
    return {
        day: dbToIsoDay(row.day),
        source,
        status: isStatus(row.status) ? row.status : KPI_DAY_SYNC_STATUS.error,
        rowsCount: row.rowsCount,
        syncedAt: row.syncedAt,
        attemptedAt: row.updatedAt ?? row.syncedAt,
        closedAt: row.closedAt,
        error: row.error,
        checkResult: parseCheckResult(row.checkResult),
        emptyReadMark: parseEmptyReadMark(row.checkResult),
        // Итог записи в таблицу — только у её строк (у остальных поля нет).
        ...(source === KPI_DAY_SYNC_SOURCE.sheet
            ? { sheetWrite: parseSheetWriteMark(row.checkResult) }
            : {}),
    };
}

const trimError = (error: string | null): string | null =>
    error === null ? null : error.slice(0, KPI_DAY_SYNC_ERROR_LIMIT);

/**
 * Состояние загрузки дней (kpi_day_sync): одна строка на портал, день и
 * источник. Только Prisma.
 */
@Injectable()
export class KpiDaySyncRepository {
    constructor(private readonly prisma: PrismaService) {}

    /** Записать состояние дня (создать строку или обновить). */
    async upsertDay(
        portalId: bigint,
        day: string,
        source: KpiDaySyncSource,
        state: KpiDaySyncWrite,
    ): Promise<void> {
        const data = {
            status: state.status,
            rowsCount: state.rowsCount,
            syncedAt: state.syncedAt,
            updatedAt: state.attemptedAt ?? state.syncedAt,
            error: trimError(state.error),
            ...(state.closedAt !== undefined
                ? { closedAt: state.closedAt }
                : {}),
        };
        await this.prisma.kpiDaySync.upsert({
            where: {
                portalId_day_source: {
                    portalId,
                    day: isoDayToDb(day),
                    source,
                },
            },
            create: {
                id: randomUUID(),
                portalId,
                day: isoDayToDb(day),
                source,
                ...data,
            },
            update: data,
        });
    }

    /** Состояние одного дня; не загружался — null. */
    async findDay(
        portalId: bigint,
        day: string,
        source: KpiDaySyncSource,
    ): Promise<KpiDaySyncState | null> {
        const row = await this.prisma.kpiDaySync.findUnique({
            where: {
                portalId_day_source: {
                    portalId,
                    day: isoDayToDb(day),
                    source,
                },
            },
        });
        return row ? toState(row) : null;
    }

    /** Состояния дней диапазона (включительно) по дню. */
    async listRange(
        portalId: bigint,
        from: string,
        to: string,
        source: KpiDaySyncSource,
    ): Promise<KpiDaySyncState[]> {
        const rows = await this.prisma.kpiDaySync.findMany({
            where: {
                portalId,
                source,
                day: { gte: isoDayToDb(from), lte: isoDayToDb(to) },
            },
            orderBy: { day: 'asc' },
        });
        return rows.map(toState);
    }

    /** Дни диапазона без успешной загрузки (нет строки или ошибка). */
    async missingDays(
        portalId: bigint,
        from: string,
        to: string,
        source: KpiDaySyncSource,
    ): Promise<string[]> {
        const ok = new Set(
            (await this.listRange(portalId, from, to, source))
                .filter(state => state.status === KPI_DAY_SYNC_STATUS.ok)
                .map(state => state.day),
        );
        return enumerateIsoDays(from, to).filter(day => !ok.has(day));
    }

    /** Все ли дни диапазона загружены со статусом ok. */
    async allDaysOk(
        portalId: bigint,
        from: string,
        to: string,
        source: KpiDaySyncSource,
    ): Promise<boolean> {
        return (
            (await this.missingDays(portalId, from, to, source)).length === 0
        );
    }

    /**
     * Когда портал загружали последний раз успешно (любой день) — момент,
     * с которого дочитка берёт правки, если у сегодняшнего дня строки нет.
     */
    async latestSyncedAt(
        portalId: bigint,
        source: KpiDaySyncSource,
    ): Promise<Date | null> {
        const row = await this.prisma.kpiDaySync.findFirst({
            where: {
                portalId,
                source,
                status: KPI_DAY_SYNC_STATUS.ok,
                syncedAt: { not: null },
            },
            orderBy: { syncedAt: 'desc' },
            select: { syncedAt: true },
        });
        return row?.syncedAt ?? null;
    }

    /**
     * Когда портал загружали впервые успешно (любой день) — с этого
     * момента первая дочитка берёт правки: иначе правки и записи задним
     * числом между загрузкой истории и первой ночью терялись бы.
     */
    async earliestSyncedAt(
        portalId: bigint,
        source: KpiDaySyncSource,
    ): Promise<Date | null> {
        const row = await this.prisma.kpiDaySync.findFirst({
            where: {
                portalId,
                source,
                status: KPI_DAY_SYNC_STATUS.ok,
                syncedAt: { not: null },
            },
            orderBy: { syncedAt: 'asc' },
            select: { syncedAt: true },
        });
        return row?.syncedAt ?? null;
    }

    /** Обновить число строк дня (дочитка дописала запись задним числом). */
    async setRowsCount(
        portalId: bigint,
        day: string,
        source: KpiDaySyncSource,
        rowsCount: number,
    ): Promise<void> {
        await this.prisma.kpiDaySync.updateMany({
            where: { portalId, day: isoDayToDb(day), source },
            data: { rowsCount },
        });
    }

    /**
     * Итог сверки дня (отметку защиты от пустой выгрузки не трогает);
     * строки дня нет — ничего не пишется.
     */
    async setCheckResult(
        portalId: bigint,
        day: string,
        source: KpiDaySyncSource,
        result: KpiDayCheckResult,
    ): Promise<void> {
        await this.patchDayJson(portalId, day, source, { checkResult: result });
    }

    /**
     * Итог записи дня в Google-таблицу (строка источника `sheet`; прочие
     * части JSON не трогает); строки дня нет — ничего не пишется.
     */
    async setSheetWriteMark(
        portalId: bigint,
        day: string,
        mark: KpiDaySheetWriteMark,
    ): Promise<void> {
        await this.patchDayJson(portalId, day, KPI_DAY_SYNC_SOURCE.sheet, {
            sheetWrite: mark,
        });
    }

    /**
     * Последняя по дню строка источника портала (с нужным статусом или
     * любая): «последний записанный день» и «последняя ошибка» списка
     * порталов в админке.
     */
    async findLatestDay(
        portalId: bigint,
        source: KpiDaySyncSource,
        status?: KpiDaySyncStatus,
    ): Promise<KpiDaySyncState | null> {
        const row = await this.prisma.kpiDaySync.findFirst({
            where: { portalId, source, ...(status ? { status } : {}) },
            orderBy: [{ day: 'desc' }, { updatedAt: 'desc' }],
        });
        return row ? toState(row) : null;
    }

    /** Отметка защиты от пустой выгрузки (null — снять); итог сверки не трогает. */
    async setEmptyReadMark(
        portalId: bigint,
        day: string,
        source: KpiDaySyncSource,
        mark: KpiDayEmptyReadMark | null,
    ): Promise<void> {
        await this.patchDayJson(portalId, day, source, { emptyReadMark: mark });
    }

    /** Прочитать JSON строки дня, слить часть и записать обратно. */
    private async patchDayJson(
        portalId: bigint,
        day: string,
        source: KpiDaySyncSource,
        patch: Parameters<typeof mergeDayJson>[1],
    ): Promise<void> {
        const where = {
            portalId_day_source: { portalId, day: isoDayToDb(day), source },
        };
        const row = await this.prisma.kpiDaySync.findUnique({
            where,
            select: { checkResult: true },
        });
        if (!row) return;
        await this.prisma.kpiDaySync.update({
            where,
            data: { checkResult: mergeDayJson(row.checkResult, patch) },
        });
    }
}
