import { KPI_TASK_CLOSED_STATUSES } from '../constants/kpi-task-store.const';

/**
 * Закрыта ли задача по статусу строки хранилища («ждёт контроля» или
 * «завершена») — то же правило, что у отчёта для строк Битрикса.
 */
export const isKpiTaskClosedStatus = (status: number): boolean =>
    KPI_TASK_CLOSED_STATUSES.includes(status);
