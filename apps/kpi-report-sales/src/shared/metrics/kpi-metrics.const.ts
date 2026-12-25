/** Имена метрик отчёта и дайджеста. */
export const KPI_METRIC = {
    jobSeconds: 'kpi_job_seconds',
    firstNumbersSeconds: 'kpi_first_numbers_seconds',
    jobsTotal: 'kpi_jobs_total',
    reportPhaseSeconds: 'kpi_report_phase_seconds',
    digestSectionSeconds: 'kpi_digest_section_seconds',
    digestBitrixReads: 'kpi_digest_bitrix_reads_total',
} as const;

/** Что считали. */
export const KPI_JOB = {
    report: 'report',
    calling: 'calling',
    digest: 'digest',
    /** Автообновление дайджеста: человек не ждёт. */
    digestAuto: 'digest_auto',
} as const;
export type KpiJob = (typeof KPI_JOB)[keyof typeof KPI_JOB];

/** Откуда взяты числа. */
export const KPI_SOURCE = {
    /** Наша база: показатели по дням или задачи. */
    store: 'store',
    bitrix: 'bitrix',
    /** Часть из базы, часть из Битрикса. */
    mixed: 'mixed',
    /** Готовое из кэша: ни базу, ни Битрикс не читали. */
    cache: 'cache',
} as const;
export type KpiSource = (typeof KPI_SOURCE)[keyof typeof KPI_SOURCE];

/** Этапы расчёта отчёта. */
export const KPI_REPORT_PHASE = {
    /**
     * Хранилище: можно ли верить, дочитка, строки. Источник `bitrix` —
     * хранилище отказало, и это время добавилось к чтению из Битрикса;
     * `mixed` — «К исполнению» дочитано из Битрикса (внутри этого же времени).
     */
    store: 'store',
    /** «Просрочено (задачи)»; идёт рядом с хранилищем, а не после. */
    tasksOverdue: 'tasks_overdue',
    /** Основной батч Битрикса. */
    bitrixBatch: 'bitrix_batch',
    /** «К исполнению» и подколонки признаков — ещё батчи Битрикса. */
    extras: 'extras',
} as const;
export type KpiReportPhase =
    (typeof KPI_REPORT_PHASE)[keyof typeof KPI_REPORT_PHASE];

/** Части дайджеста. */
export const KPI_DIGEST_SECTION = {
    records: 'records',
    calls: 'calls',
    tasks: 'tasks',
    overdue: 'overdue',
    presentations: 'presentations',
} as const;
export type KpiDigestSection =
    (typeof KPI_DIGEST_SECTION)[keyof typeof KPI_DIGEST_SECTION];

/** Что дайджест читал из Битрикса поштучно. */
export const KPI_DIGEST_READ = {
    tasks: 'tasks',
    taskHistory: 'task_history',
    presentationRequests: 'presentation_requests',
} as const;
export type KpiDigestRead =
    (typeof KPI_DIGEST_READ)[keyof typeof KPI_DIGEST_READ];

/** Границы — вокруг целей плана: отчёт 5 с, дайджест 20–30 с. */
export const KPI_SECONDS_BUCKETS = [2, 5, 10, 20, 30, 60, 180];
/** Этапы короче целого расчёта: нужны доли секунды. */
export const KPI_PHASE_BUCKETS = [0.3, 1, 3, 10, 20, 60, 120, 300];

/**
 * Сочетаний «портал × работа × источник» в гистограмме времени: 20 порталов
 * по шесть разных. Не влезло — портал `other`.
 */
export const KPI_JOB_COMBINATIONS_MAX = 120;
