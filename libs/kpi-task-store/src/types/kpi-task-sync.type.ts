import type { KpiTaskSyncStatus } from '../constants/kpi-task-store.const';

/** Строка состояния загрузки задач портала (kpi_task_sync). */
export interface KpiTaskSyncState {
    portalId: bigint;
    /** Группа обзвона, для которой загружены задачи. */
    groupId: number | null;
    /** До какого CHANGED_DATE дочитано (UTC). */
    cursorChangedAt: Date | null;
    /** Конец последней удачной полной перечитки. */
    fullLoadedAt: Date | null;
    /** Конец последней удачной ночной перечитки открытых задач. */
    openReloadedAt: Date | null;
    /** Конец последней удачной дочитки. */
    deltaAt: Date | null;
    status: KpiTaskSyncStatus;
    rowsCount: number;
    error: string | null;
    createdAt: Date | null;
    /** Последняя запись строки (начало или конец прохода). */
    updatedAt: Date | null;
}

/**
 * Что записать в строку состояния: статус — всегда, остальное — только
 * переданное (не передано — не трогать; null — очистить).
 */
export interface KpiTaskSyncWrite {
    status: KpiTaskSyncStatus;
    groupId?: number | null;
    cursorChangedAt?: Date | null;
    fullLoadedAt?: Date | null;
    openReloadedAt?: Date | null;
    deltaAt?: Date | null;
    rowsCount?: number;
    error?: string | null;
}
