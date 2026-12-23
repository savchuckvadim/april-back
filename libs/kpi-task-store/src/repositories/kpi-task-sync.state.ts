/**
 * Строка kpi_task_sync ↔ состояние загрузки (чистые функции): незнакомый
 * статус читается как ошибка, длинный текст ошибки обрезается, в запись
 * попадают только переданные поля.
 */
import type { KpiTaskSync } from 'generated/prisma';
import {
    KPI_TASK_SYNC_ERROR_LIMIT,
    KPI_TASK_SYNC_STATUS,
    KPI_TASK_SYNC_STATUSES,
    type KpiTaskSyncStatus,
} from '../constants/kpi-task-store.const';
import type {
    KpiTaskSyncState,
    KpiTaskSyncWrite,
} from '../types/kpi-task-sync.type';

const isStatus = (value: string): value is KpiTaskSyncStatus =>
    (KPI_TASK_SYNC_STATUSES as readonly string[]).includes(value);

export function toSyncState(row: KpiTaskSync): KpiTaskSyncState {
    return {
        portalId: row.portalId,
        groupId: row.groupId,
        cursorChangedAt: row.cursorChangedAt,
        fullLoadedAt: row.fullLoadedAt,
        openReloadedAt: row.openReloadedAt,
        deltaAt: row.deltaAt,
        status: isStatus(row.status) ? row.status : KPI_TASK_SYNC_STATUS.error,
        rowsCount: row.rowsCount,
        error: row.error,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    };
}

export const trimSyncError = (error: string | null): string | null =>
    error === null ? null : error.slice(0, KPI_TASK_SYNC_ERROR_LIMIT);

/**
 * Записываемые поля строки — простые значения, годятся и для вставки, и
 * для обновления.
 */
export type KpiTaskSyncData = KpiTaskSyncWrite & { updatedAt: Date };

/** Записываемые поля строки: статус и момент записи — всегда, остальное — переданное. */
export function syncWriteData(
    write: KpiTaskSyncWrite,
    now: Date,
): KpiTaskSyncData {
    return {
        status: write.status,
        updatedAt: now,
        ...(write.groupId !== undefined ? { groupId: write.groupId } : {}),
        ...(write.cursorChangedAt !== undefined
            ? { cursorChangedAt: write.cursorChangedAt }
            : {}),
        ...(write.fullLoadedAt !== undefined
            ? { fullLoadedAt: write.fullLoadedAt }
            : {}),
        ...(write.openReloadedAt !== undefined
            ? { openReloadedAt: write.openReloadedAt }
            : {}),
        ...(write.deltaAt !== undefined ? { deltaAt: write.deltaAt } : {}),
        ...(write.rowsCount !== undefined
            ? { rowsCount: write.rowsCount }
            : {}),
        ...(write.error !== undefined
            ? { error: trimSyncError(write.error) }
            : {}),
    };
}
