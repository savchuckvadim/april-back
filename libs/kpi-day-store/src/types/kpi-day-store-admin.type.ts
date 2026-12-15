import type { KpiDayViewStatus } from '../constants/kpi-day-store.const';
import type { IsoDayRange } from '../lib/kpi-day.util';
import type { KpiDayCheckResult } from './kpi-day-sync.type';

/** Состояние одного дня для админки. */
export interface KpiDayStoreDayStatus {
    /** День YYYY-MM-DD. */
    day: string;
    status: KpiDayViewStatus;
    rowsCount: number;
    /** Когда загружен (ISO); не загружался — null. */
    syncedAt: string | null;
    /** День закрыт: ночная перечитка прошла. */
    closed: boolean;
    closedAt: string | null;
    error: string | null;
    /** Итог сверки дня (только у отчётов ровно за этот день). */
    check: KpiDayCheckResult | null;
}

/** Сводка по диапазону. */
export interface KpiDayStoreStatusSummary {
    ok: number;
    error: number;
    missing: number;
    closed: number;
    /** Строк хранилища за дни диапазона. */
    rows: number;
}

/** Дни одного источника: сводка и каждый день диапазона. */
export interface KpiDayStoreSourceStatus {
    summary: KpiDayStoreStatusSummary;
    days: KpiDayStoreDayStatus[];
}

/** Ответ GET admin/kpi-day-store/status: записи (как раньше) и телефония. */
export interface KpiDayStoreStatus extends KpiDayStoreSourceStatus {
    domain: string;
    from: string;
    to: string;
    /** Телефония по часам (source calls): число строк дня — звонков за день. */
    calls: KpiDayStoreSourceStatus;
}

/** Чем кончилась постановка загрузки из админки. */
export const KPI_DAY_STORE_JOBS_STATUS = {
    /** Поставлен первый месяц, остальные — цепочкой. */
    queued: 'queued',
    /** У портала уже идёт или ждёт загрузка — новая не ставится. */
    alreadyRunning: 'already-running',
} as const;
export type KpiDayStoreJobsStatus =
    (typeof KPI_DAY_STORE_JOBS_STATUS)[keyof typeof KPI_DAY_STORE_JOBS_STATUS];

/** Ответ POST backfill / resync. */
export interface KpiDayStoreJobsResult {
    domain: string;
    from: string;
    to: string;
    status: KpiDayStoreJobsStatus;
    /** Пояснение для человека. */
    message: string;
    /** Месяцы диапазона по порядку загрузки (пусто, если не ставили). */
    months: IsoDayRange[];
    /** jobId первого месяца; не ставили — null. */
    jobId: string | null;
}
