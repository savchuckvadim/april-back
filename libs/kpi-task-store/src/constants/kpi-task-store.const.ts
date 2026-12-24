/**
 * Константы хранилища задач группы обзвона (таблицы kpi_task_facts и
 * kpi_task_sync): статусы загрузки, закрытые статусы задач, пределы записи.
 * Никаких строк и чисел руками в остальном коде (правило pbx-typing):
 * runtime-массивы as const переиспользуются в Swagger enum.
 */
import { EBXTaskStatus } from '@lib/bitrix/domain/tasks/task/interface/task.interface';

/** Статус загрузки портала (колонка kpi_task_sync.status). */
export const KPI_TASK_SYNC_STATUS = {
    ok: 'ok',
    error: 'error',
    /** Проход идёт (или оборвался, не дойдя до конца). */
    loading: 'loading',
} as const;
export type KpiTaskSyncStatus =
    (typeof KPI_TASK_SYNC_STATUS)[keyof typeof KPI_TASK_SYNC_STATUS];
/** Runtime-массив статусов — для Swagger enum и разбора строки. */
export const KPI_TASK_SYNC_STATUSES: readonly KpiTaskSyncStatus[] =
    Object.values(KPI_TASK_SYNC_STATUS);

/**
 * Закрытые задачи (колонка kpi_task_facts.status — REAL_STATUS числом):
 * «ждёт контроля» и «завершена» — то же правило, что у отчёта
 * (REPORT_TASK_CLOSED_STATUSES в kpi-report-sales).
 */
export const KPI_TASK_CLOSED_STATUSES: readonly number[] = [
    EBXTaskStatus.SUPPOSEDLY_COMPLETED,
    EBXTaskStatus.COMPLETED,
].map(Number);

/** Сколько строк пишется и удаляется одной командой (параметры MySQL ограничены). */
export const KPI_TASK_FACT_WRITE_CHUNK = 1_000;

/** Сколько id читается за один запрос при обходе строк портала. */
export const KPI_TASK_FACT_SCAN_PAGE = 5_000;

/** Таймаут транзакции записи пачки (до тысячи строк). */
export const KPI_TASK_FACT_TX_TIMEOUT_MS = 60_000;

/** Сколько ждать соединения под транзакцию записи пачки. */
export const KPI_TASK_FACT_TX_MAX_WAIT_MS = 10_000;

/** Предел длины текста ошибки (колонка TEXT, но журнал читают люди). */
export const KPI_TASK_SYNC_ERROR_LIMIT = 2_000;

/** Метка строк журнала хранилища задач. */
export const KPI_TASK_STORE_LOG_TAG = '[task-store]';

/** Метка строк сверки «Битрикс против базы» (режим shadow). */
export const KPI_TASK_STORE_CHECK_LOG_TAG = '[task-store check]';
