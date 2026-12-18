/**
 * Детерминированные ключи кэша/jobId дневного дайджеста.
 *
 * Партиции дня (события, план на день, звонки) НЕ зависят от состава
 * сотрудников — собираются по всему порталу; domain в ключ добавляет
 * сам AppCache. Конверт результата и jobId зависят от выборки
 * (usersKey), как у kpi-report.
 */
import type { IsoDate } from '../../shared/lib/month-segments.util';
import {
    KPI_DIGEST_CACHE_VERSION,
    KPI_DIGEST_JOB_ID_FORCE_SUFFIX,
} from '../constants/digest.const';

const V = KPI_DIGEST_CACHE_VERSION;

/** Партиция событий дня (записи списка sales_kpi по всему порталу). */
export const buildDigestDayKey = (date: IsoDate): string => `${V}:day:${date}`;

/** Партиция «запланировано на начало дня». */
export const buildDigestPlannedKey = (date: IsoDate): string =>
    `${V}:planned:${date}`;

/** Партиция фактических звонков дня. */
export const buildDigestCallsKey = (date: IsoDate): string =>
    `${V}:calls:${date}`;

/** Партиция презентаций и продаж дня (сделки). */
export const buildDigestPresentationsKey = (date: IsoDate): string =>
    `${V}:pres:${date}`;

/**
 * Снимок «просрочено сейчас» по выборке сотрудников (запрошенные и все
 * ответственные дня): от дня не зависит, короткий TTL.
 */
export const buildDigestOverdueKey = (usersKey: string): string =>
    `${V}:overdue:${usersKey}`;

/** Партиция задач дня одного сотрудника (колонки рядом с «План CRM»). */
export const buildDigestTasksKey = (date: IsoDate, userId: number): string =>
    `${V}:tasks:${date}:${userId}`;

/**
 * История задачи: ключ — id и момент последнего изменения (мс). Задача
 * поменялась — новый ключ, старая запись доживает TTL; от дня не зависит,
 * поэтому соседние дни и повторные подсчёты историю не перечитывают.
 */
export const buildDigestTaskHistoryKey = (
    taskId: number,
    changedAt: number | null,
): string => `${V}:task-hist:${taskId}:${changedAt ?? 'none'}`;

/** Конверт результата по выборке сотрудников. */
export const buildDigestResultKey = (date: IsoDate, usersKey: string): string =>
    `${V}:result:${date}:${usersKey}`;

/**
 * jobId генерации: точный запрос (портал, день, итоговый набор сотрудников)
 * — одинаковые запросы Bull схлопывает в один расчёт. «Пересчитать» — своя
 * задача (хвост `:force`): идущий обычный расчёт того же ключа её не
 * поглощает, два «Пересчитать» подряд схлопываются.
 */
export const buildDigestJobId = (
    domain: string,
    date: IsoDate,
    usersKey: string,
    force = false,
): string =>
    `digest:${V}:${domain}:${date}:${usersKey}` +
    (force ? KPI_DIGEST_JOB_ID_FORCE_SUFFIX : '');

/**
 * Эхо-ключ запроса для фронта: формат отчёта `${from}|${to}|${usersKey}`
 * с префиксом вида периода — ключ однозначен и для будущих видов.
 */
export const buildDigestRequestKey = (
    date: IsoDate,
    usersKey: string,
): string => `day|${date}|${date}|${usersKey}`;

/**
 * Префикс ключей всех партиций одного дня — для точечного сброса. История
 * задач от дня не зависит и сбросом дня не трогается.
 */
export const buildDigestDayKeyPrefixes = (date: IsoDate): string[] => [
    buildDigestDayKey(date),
    buildDigestPlannedKey(date),
    buildDigestCallsKey(date),
    buildDigestPresentationsKey(date),
    `${V}:tasks:${date}:`,
    `${V}:result:${date}:`,
];
