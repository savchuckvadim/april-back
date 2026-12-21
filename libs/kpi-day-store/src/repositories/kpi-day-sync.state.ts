/**
 * Строка kpi_day_sync → состояние дня (чистые функции): незнакомый источник
 * читается как events (новый источник обязан быть в KPI_DAY_SYNC_SOURCE),
 * части JSON — своими разборщиками.
 */
import type { KpiDaySync } from 'generated/prisma';
import {
    KPI_DAY_SYNC_ERROR_LIMIT,
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_SYNC_STATUS,
    type KpiDaySyncSource,
    type KpiDaySyncStatus,
} from '../constants/kpi-day-store.const';
import { dbToIsoDay } from '../lib/kpi-db-date.util';
import type { KpiDaySyncState } from '../types/kpi-day-sync.type';
import {
    parseCheckResult,
    parseEmptyReadMark,
    parseSheetWriteMark,
} from './kpi-day-sync.json';

const SOURCES: readonly string[] = Object.values(KPI_DAY_SYNC_SOURCE);
const STATUSES: readonly string[] = Object.values(KPI_DAY_SYNC_STATUS);

const isSource = (value: string): value is KpiDaySyncSource =>
    SOURCES.includes(value);
const isStatus = (value: string): value is KpiDaySyncStatus =>
    STATUSES.includes(value);

export function toState(row: KpiDaySync): KpiDaySyncState {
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

export const trimError = (error: string | null): string | null =>
    error === null ? null : error.slice(0, KPI_DAY_SYNC_ERROR_LIMIT);
