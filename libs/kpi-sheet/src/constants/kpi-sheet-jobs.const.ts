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
    /** Номер повтора после «портал занят» (нет — первый запуск). */
    retry?: number;
}

/** Снимок «Просрочено на конец дня» портала за местный день. */
export interface KpiSheetOverdueSnapshotJob {
    kind: typeof KPI_SHEET_JOB_KIND.overdueSnapshot;
    domain: string;
    day: string;
    /** Догоняющий снимок после полуночи (23:50 не сняли). */
    catchUp?: boolean;
}

export type KpiSheetQueueJob = KpiSheetWriteJob | KpiSheetOverdueSnapshotJob;

/** Без повторов: ошибка дня пишется в его состояние, следующая ночь повторит. */
export const KPI_SHEET_JOB_OPTIONS = {
    attempts: 1,
    timeout: 600_000,
    removeOnComplete: 100,
    removeOnFail: 50,
} as const;

/**
 * Снимок «Просрочено на конец дня» — 3 попытки с паузой 90 с (ревью
 * 21.12, schedule#0): значение не восстановить задним числом.
 */
export const KPI_SHEET_OVERDUE_JOB_OPTIONS = {
    ...KPI_SHEET_JOB_OPTIONS,
    attempts: 3,
    backoff: { type: 'fixed', delay: 90_000 },
} as const;

/**
 * Портал занят (замок листа или портала, перечитка хранилища) — джоба
 * ставится заново через 5 минут, не больше 3 раз; дальше — ошибка дней
 * «портал занят» и тревога (ревью 21.12, schedule#2).
 */
export const KPI_SHEET_BUSY_RETRY = {
    attempts: 3,
    delayMs: 5 * 60 * 1000,
} as const;

/** jobId повтора: исходный jobId и номер повтора. */
export const kpiSheetRetryJobId = (baseJobId: string, retry: number): string =>
    `${baseJobId}:retry-${retry}`;

const JOB_ID_PREFIX = 'kpi-google-sheet';

/** jobId записи: причина, домен, дни (нет — default), метка. */
export function kpiSheetWriteJobId(
    job: Pick<KpiSheetWriteJob, 'reason' | 'domain' | 'from' | 'to' | 'stamp'>,
): string {
    const range = `${job.from ?? 'default'}:${job.to ?? 'default'}`;
    return `${JOB_ID_PREFIX}:${job.reason}:${job.domain}:${range}:${job.stamp}`;
}

/** jobId снимка: домен и день (догоняющий — ещё и местный час); повтор тика дубля не даёт. */
export function kpiSheetOverdueJobId(
    job: Pick<KpiSheetOverdueSnapshotJob, 'domain' | 'day'>,
    catchUpHour?: number,
): string {
    const base = `${JOB_ID_PREFIX}:overdue:${job.domain}:${job.day}`;
    return catchUpHour === undefined ? base : `${base}:catchup-${catchUpHour}`;
}
