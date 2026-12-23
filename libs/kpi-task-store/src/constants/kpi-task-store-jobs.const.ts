/**
 * Контракт очереди хранилища задач (`QueueNames.KPI_TASK_STORE`, одно имя
 * джобы `KPI_TASK_STORE_TASK`, вид прохода — в `kind`, как у хранилища
 * дней): один обработчик — одна задача за раз на инстанс (у Bull
 * concurrency складывается по именам, три имени дали бы три прохода
 * сразу). Джобы ставят админка (`KpiTaskStoreJobsService.reload`) и
 * расписание kpi-report-sales (`KpiTaskStoreJobsService.enqueue`);
 * выполняет воркер kpi-report-sales.
 */
import { JobNames, QueueNames } from '@lib/queue';

export const KPI_TASK_STORE_QUEUE = QueueNames.KPI_TASK_STORE;
export const KPI_TASK_STORE_JOB_NAME = JobNames.KPI_TASK_STORE_TASK;

/** Вид прохода. */
export const KPI_TASK_STORE_JOB_KIND = {
    /** Дочитка задач, изменённых после курсора (днём по интервалу). */
    delta: 'delta',
    /** Перечитка открытых задач группы (каждую ночь, кроме ночи полной). */
    openReload: 'open-reload',
    /** Полная перечитка группы (раз в неделю ночью, первая загрузка, смена группы). */
    fullReload: 'full-reload',
} as const;
export type KpiTaskStoreJobKind =
    (typeof KPI_TASK_STORE_JOB_KIND)[keyof typeof KPI_TASK_STORE_JOB_KIND];
export const KPI_TASK_STORE_JOB_KINDS: readonly KpiTaskStoreJobKind[] =
    Object.values(KPI_TASK_STORE_JOB_KIND);

/** Кто поставил джобу: для журнала и jobId. */
export const KPI_TASK_STORE_TRIGGER = {
    /** Днём по интервалу настройки портала. */
    schedule: 'schedule',
    /** Ночной проход 03:30 по местному времени. */
    nightly: 'nightly',
    /** Кнопка в админке. */
    admin: 'admin',
} as const;
export type KpiTaskStoreTrigger =
    (typeof KPI_TASK_STORE_TRIGGER)[keyof typeof KPI_TASK_STORE_TRIGGER];

/** Что перечитать по кнопке в админке. */
export const KPI_TASK_STORE_RELOAD_SCOPE = {
    full: 'full',
    open: 'open',
} as const;
export type KpiTaskStoreReloadScope =
    (typeof KPI_TASK_STORE_RELOAD_SCOPE)[keyof typeof KPI_TASK_STORE_RELOAD_SCOPE];
export const KPI_TASK_STORE_RELOAD_SCOPES: readonly KpiTaskStoreReloadScope[] =
    Object.values(KPI_TASK_STORE_RELOAD_SCOPE);

/** Кнопка админки → вид прохода. */
export const KPI_TASK_STORE_RELOAD_KIND = {
    [KPI_TASK_STORE_RELOAD_SCOPE.full]: KPI_TASK_STORE_JOB_KIND.fullReload,
    [KPI_TASK_STORE_RELOAD_SCOPE.open]: KPI_TASK_STORE_JOB_KIND.openReload,
} as const satisfies Record<KpiTaskStoreReloadScope, KpiTaskStoreJobKind>;

/** Джоба прохода портала. */
export interface KpiTaskStoreJob {
    kind: KpiTaskStoreJobKind;
    domain: string;
    trigger: KpiTaskStoreTrigger;
    /**
     * Метка для jobId: у ночи — местная дата портала (YYYY-MM-DD), у
     * дочитки по расписанию — слот, у кнопки — время постановки (мс).
     */
    slot: string;
    /**
     * Повтор ночной джобы или кнопки после занятой фоновой полосы или
     * замка портала (1, 2, …); у первой постановки нет.
     */
    attempt?: number;
}

/**
 * Опции джоб: без повторов (следующий тик или ночь всё поправят);
 * таймаут — с запасом на полную перечитку большого портала с ожиданием
 * окна лимита Битрикса.
 */
export const KPI_TASK_STORE_JOB_OPTIONS = {
    attempts: 1,
    timeout: 3_600_000,
    removeOnComplete: 100,
    removeOnFail: 50,
} as const;

const JOB_ID_PREFIX = 'kpi-task-store';

/**
 * jobId джобы. Ночь — одна на портал и местную дату, какой бы проход ни
 * выбрал тик (повторный тик дубля не даёт); остальные — по поставившему,
 * виду, порталу и метке. Повтор после занятой полосы — с номером попытки
 * (первая джоба остаётся в очереди и новый тик её не дублирует).
 */
export function kpiTaskStoreJobId(job: KpiTaskStoreJob): string {
    const retry = job.attempt ? `:retry${job.attempt}` : '';
    if (job.trigger === KPI_TASK_STORE_TRIGGER.nightly) {
        return `${JOB_ID_PREFIX}:${job.trigger}:${job.domain}:${job.slot}${retry}`;
    }
    return `${JOB_ID_PREFIX}:${job.trigger}:${job.kind}:${job.domain}:${job.slot}${retry}`;
}
