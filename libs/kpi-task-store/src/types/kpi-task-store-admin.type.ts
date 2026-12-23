import type { ReportTaskStoreMode } from '@lib/portal-lib/store/app-settings';
import type { KpiTaskSyncStatus } from '../constants/kpi-task-store.const';
import type {
    KpiTaskStoreJobKind,
    KpiTaskStoreReloadScope,
} from '../constants/kpi-task-store-jobs.const';

/** Строка состояния загрузки для админки (даты — ISO). */
export interface KpiTaskStoreSyncView {
    groupId: number | null;
    cursorChangedAt: string | null;
    fullLoadedAt: string | null;
    openReloadedAt: string | null;
    deltaAt: string | null;
    status: KpiTaskSyncStatus;
    rowsCount: number;
    error: string | null;
    updatedAt: string | null;
}

/** Ответ GET admin/kpi-task-store/status. */
export interface KpiTaskStoreStatus {
    domain: string;
    /** Режим портала (report_task_store_mode). */
    mode: ReportTaskStoreMode;
    /** Интервал дочитки, мин (report_task_store_refresh_interval_min). */
    refreshIntervalMin: number;
    /** Строка kpi_task_sync; загрузки ещё не было — null. */
    sync: KpiTaskStoreSyncView | null;
    /** Строк портала в kpi_task_facts. */
    rows: number;
    /** Из них открытых. */
    open: number;
    /** Открытых со сроком раньше момента ответа. */
    overdueNow: number;
    /** Момент ответа (ISO) — от него «просрочено сейчас». */
    checkedAt: string;
}

/** Чем кончилась постановка перечитки из админки. */
export const KPI_TASK_STORE_RELOAD_STATUS = {
    queued: 'queued',
    /** У портала уже ждёт или идёт перечитка — новая не ставится. */
    alreadyRunning: 'already-running',
} as const;
export type KpiTaskStoreReloadStatus =
    (typeof KPI_TASK_STORE_RELOAD_STATUS)[keyof typeof KPI_TASK_STORE_RELOAD_STATUS];
export const KPI_TASK_STORE_RELOAD_STATUSES: readonly KpiTaskStoreReloadStatus[] =
    Object.values(KPI_TASK_STORE_RELOAD_STATUS);

/** Ответ POST admin/kpi-task-store/reload. */
export interface KpiTaskStoreReloadResult {
    domain: string;
    scope: KpiTaskStoreReloadScope;
    kind: KpiTaskStoreJobKind;
    status: KpiTaskStoreReloadStatus;
    /** Пояснение для человека. */
    message: string;
    /** jobId в очереди kpi-task-store; не ставили — null. */
    jobId: string | null;
}
