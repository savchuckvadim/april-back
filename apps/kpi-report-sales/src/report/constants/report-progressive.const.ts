/**
 * KPI-отчёт по частям (задача 7 плана первой загрузки, по образцу дайджеста —
 * задача 6): клиент с флагом `progressive` получает промежуточный ответ
 * (`partial`) — цифры уже есть, но предварительные: хранилище на момент
 * последней удачной дочитки (`dataAsOf`) и/или без колонок, которые ещё
 * считаются (`pending`). Итог — как раньше (`ready`, WS `kpi-report:done`).
 */
import { REPORT_DUE_INNER_CODES } from '../lib/report-due.util';
import { REPORT_TASKS_OVERDUE_COLUMN } from '../lib/report-extra-columns.util';
import { KPI_QUEUE_RESPONSE_STATUSES } from './report-queue.const';

/**
 * Статусы ответа POST kpi-report/get в режиме queue: статусы очереди и
 * partial — данные есть, но предварительные (только с `progressive`).
 */
export const KPI_REPORT_RESPONSE_STATUSES = [
    ...KPI_QUEUE_RESPONSE_STATUSES,
    'partial',
] as const;
export type KpiReportResponseStatus =
    (typeof KPI_REPORT_RESPONSE_STATUSES)[number];

/**
 * Статус промежуточного ответа: в конверте POST, в теле WS
 * `kpi-report:partial` и в конверте кэша результата.
 */
export const KPI_REPORT_PARTIAL_STATUS =
    'partial' as const satisfies KpiReportResponseStatus;

/**
 * TTL промежуточного конверта: живёт до итога, но зависшая задача (выкладка,
 * падение процесса) не оставляет его надолго — опрос снова поставит расчёт.
 * Итог пишется прежним сроком (`reportResultTtlFor`).
 */
export const KPI_REPORT_PARTIAL_TTL_SECONDS = 10 * 60;

/**
 * Колонки, которые в промежуточном ответе могут быть ещё не посчитаны (код
 * колонки — innerCode показателя): на экране «…», а не ноль. Сейчас —
 * «Просрочено (задачи)» и «К исполнению» (сводная и группы), пока они
 * читаются из Битрикса, а события уже взяты из хранилища.
 */
export const KPI_REPORT_PENDING_COLUMNS = [
    REPORT_TASKS_OVERDUE_COLUMN.innerCode,
    ...REPORT_DUE_INNER_CODES,
] as const;
export type KpiReportPendingColumn =
    (typeof KPI_REPORT_PENDING_COLUMNS)[number];
