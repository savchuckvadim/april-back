/**
 * Контракт очереди хранилища показателей по дням (`QueueNames.KPI_DAY_STORE`,
 * одно имя джобы `KPI_DAY_STORE_TASK`, вид — в `kind`): джобы ставят админка
 * (`KpiDayStoreJobsService`) и kpi-report-sales (ночной планировщик,
 * сверка отчёта); выполняет воркер kpi-report-sales — одну за раз.
 */
import { JobNames, QueueNames } from '@lib/queue';
import type { IsoDayRange } from '../lib/kpi-day.util';
import { KPI_DAY_SYNC_SOURCE } from './kpi-day-store.const';

export const KPI_DAY_STORE_QUEUE = QueueNames.KPI_DAY_STORE;
export const KPI_DAY_STORE_JOB_NAME = JobNames.KPI_DAY_STORE_TASK;

/** Вид задачи очереди. */
export const KPI_DAY_STORE_JOB_KIND = {
    /** Загрузить дни диапазона (история или перечитка), месяцы — цепочкой. */
    range: 'range',
    /** Ночная задача портала. */
    nightly: 'nightly',
    /** Сверка отчёта с хранилищем (данные — у приложения). */
    check: 'check',
} as const;
export type KpiDayStoreJobKind =
    (typeof KPI_DAY_STORE_JOB_KIND)[keyof typeof KPI_DAY_STORE_JOB_KIND];

/** Почему грузится диапазон дней: для журнала и jobId. */
export const KPI_DAY_STORE_SYNC_REASON = {
    /** «Перечитать» из админки — каждый день заново. */
    resync: 'resync',
    /** Загрузка истории из админки — закрытые загруженные дни мимо. */
    backfill: 'backfill',
    /** «Пересчитать» отчёта в режиме хранилища `on` — дни периода заново. */
    report: 'report',
} as const;
export type KpiDayStoreSyncReason =
    (typeof KPI_DAY_STORE_SYNC_REASON)[keyof typeof KPI_DAY_STORE_SYNC_REASON];

/** Что грузит джоба диапазона: записи и/или телефонию. */
export const KPI_DAY_STORE_RANGE_SOURCES = [
    KPI_DAY_SYNC_SOURCE.events,
    KPI_DAY_SYNC_SOURCE.calls,
] as const;
export type KpiDayStoreRangeSource =
    (typeof KPI_DAY_STORE_RANGE_SOURCES)[number];

/** Джоба загрузки диапазона дней портала: один месяц, остальные — цепочкой. */
export interface KpiDayStoreRangeJob extends IsoDayRange {
    kind: typeof KPI_DAY_STORE_JOB_KIND.range;
    domain: string;
    reason: KpiDayStoreSyncReason;
    /** Ручная перечитка без защиты от пустой выгрузки. */
    force?: boolean;
    /** Метка запуска — общая для всех месяцев цепочки (jobId). */
    stamp: string;
    /** Следующие месяцы: воркер ставит первый из них после этого. */
    chain: IsoDayRange[];
    /** Что грузить; не задано — записи и телефонию. */
    sources?: KpiDayStoreRangeSource[];
}

/** Ночная задача портала: дочитка, три прошлых дня, догон, самопроверка. */
export interface KpiDayStoreNightlyJob {
    kind: typeof KPI_DAY_STORE_JOB_KIND.nightly;
    domain: string;
    /** Местный «сегодня» портала в момент тика (YYYY-MM-DD). */
    today: string;
}

/**
 * Опции джоб: без приоритетов и повторов — ошибка дня пишется в его строку
 * состояния и диапазон не останавливает; таймаут с запасом на месяц gsirk.
 */
export const KPI_DAY_STORE_JOB_OPTIONS = {
    attempts: 1,
    timeout: 1_800_000,
    removeOnComplete: 100,
    removeOnFail: 50,
} as const;

/**
 * Опции джобы сверки: завершённая и упавшая удаляются сразу — иначе джоба
 * с тем же jobId (портал, период, состав) блокировала бы повторную сверку.
 */
export const KPI_DAY_STORE_CHECK_JOB_OPTIONS = {
    ...KPI_DAY_STORE_JOB_OPTIONS,
    removeOnComplete: true,
    removeOnFail: true,
} as const;

/**
 * Опции перечитки по «Пересчитать» отчёта: завершённая и упавшая
 * удаляются сразу — jobId детерминирован (портал, период, источник), и
 * следующая перечитка того же периода не должна молча отбрасываться.
 */
export const KPI_DAY_STORE_REREAD_JOB_OPTIONS = KPI_DAY_STORE_CHECK_JOB_OPTIONS;

const JOB_ID_PREFIX = 'kpi-day-store';

/** jobId месяца цепочки: причина, домен, диапазон, метка запуска. */
export function kpiDayStoreRangeJobId(
    job: Pick<
        KpiDayStoreRangeJob,
        'domain' | 'from' | 'to' | 'reason' | 'stamp'
    >,
): string {
    return `${JOB_ID_PREFIX}:${job.reason}:${job.domain}:${job.from}:${job.to}:${job.stamp}`;
}

/** jobId перечитки по «Пересчитать»: портал, период, источник — дубли схлопываются. */
export function kpiDayStoreRereadJobId(
    domain: string,
    period: IsoDayRange,
    source: KpiDayStoreRangeSource,
): string {
    return `${JOB_ID_PREFIX}:${KPI_DAY_STORE_SYNC_REASON.report}:${domain}:${period.from}:${period.to}:${source}`;
}

/** jobId ночной задачи: дата портала — повторный тик дубля не даёт. */
export function kpiDayStoreNightlyJobId(
    job: Pick<KpiDayStoreNightlyJob, 'domain' | 'today'>,
): string {
    return `${JOB_ID_PREFIX}:nightly:${job.domain}:${job.today}`;
}

/** jobId сверки: портал, период, отпечаток состава сотрудников (дедуп). */
export function kpiDayStoreCheckJobId(
    domain: string,
    period: IsoDayRange,
    usersKey: string,
): string {
    return `${JOB_ID_PREFIX}:check:${domain}:${period.from}:${period.to}:${usersKey}`;
}
