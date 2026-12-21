/**
 * Контракт очереди записи в Google-таблицы (`QueueNames.KPI_GOOGLE_SHEET`,
 * одно имя джобы, вид — в `kind`): джобы ставят админка
 * (`KpiSheetJobsService`) и kpi-report-sales (расписание); выполняет
 * воркер kpi-report-sales — одну за раз. Порядок выкладки: admin и
 * kpi-report-sales вместе (старый воркер не знает новую очередь).
 */
import { JobNames, QueueNames } from '@lib/queue';

export const KPI_SHEET_QUEUE = QueueNames.KPI_GOOGLE_SHEET;
export const KPI_SHEET_JOB_NAME = JobNames.KPI_GOOGLE_SHEET_TASK;

/** Вид задачи. */
export const KPI_SHEET_JOB_KIND = {
    /** Записать дни на лист. */
    write: 'write',
    /** Снимок «Просрочено на конец дня» (23:50 по местному времени). */
    overdueSnapshot: 'overdue_snapshot',
} as const;
export type KpiSheetJobKind =
    (typeof KPI_SHEET_JOB_KIND)[keyof typeof KPI_SHEET_JOB_KIND];

/** Откуда запись: ночь, сегодняшний час или кнопка в админке. */
export const KPI_SHEET_WRITE_REASON = {
    nightly: 'nightly',
    today: 'today',
    manual: 'manual',
} as const;
export type KpiSheetWriteReason =
    (typeof KPI_SHEET_WRITE_REASON)[keyof typeof KPI_SHEET_WRITE_REASON];

/** Записать дни портала; без from/to (кнопка) — окно ночной записи. */
export interface KpiSheetWriteJob {
    kind: typeof KPI_SHEET_JOB_KIND.write;
    domain: string;
    reason: KpiSheetWriteReason;
    from?: string;
    to?: string;
    /** Метка запуска (jobId уникален: Bull не повторяет jobId из хранимых). */
    stamp: string;
}

/** Снимок «Просрочено на конец дня» портала за местный день. */
export interface KpiSheetOverdueSnapshotJob {
    kind: typeof KPI_SHEET_JOB_KIND.overdueSnapshot;
    domain: string;
    day: string;
}

export type KpiSheetQueueJob = KpiSheetWriteJob | KpiSheetOverdueSnapshotJob;

/** Без повторов: ошибка дня пишется в его состояние, следующая ночь повторит. */
export const KPI_SHEET_JOB_OPTIONS = {
    attempts: 1,
    timeout: 600_000,
    removeOnComplete: 100,
    removeOnFail: 50,
} as const;

const JOB_ID_PREFIX = 'kpi-google-sheet';

/** jobId записи: причина, домен, дни (нет — default), метка. */
export function kpiSheetWriteJobId(
    job: Pick<KpiSheetWriteJob, 'reason' | 'domain' | 'from' | 'to' | 'stamp'>,
): string {
    const range = `${job.from ?? 'default'}:${job.to ?? 'default'}`;
    return `${JOB_ID_PREFIX}:${job.reason}:${job.domain}:${range}:${job.stamp}`;
}

/** jobId снимка: домен и день — повторный тик дубля не даёт. */
export function kpiSheetOverdueJobId(
    job: Pick<KpiSheetOverdueSnapshotJob, 'domain' | 'day'>,
): string {
    return `${JOB_ID_PREFIX}:overdue:${job.domain}:${job.day}`;
}
