/**
 * Детерминированные ключи кэша/jobId дневного дайджеста.
 *
 * Партиции дня (события, план на день, звонки) НЕ зависят от состава
 * сотрудников — собираются по всему порталу; domain в ключ добавляет
 * сам AppCache. Конверт результата и jobId зависят от выборки
 * (usersKey), как у kpi-report.
 */
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { KPI_DIGEST_CACHE_VERSION } from '../constants/digest.const';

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
 * ответственные дня) на день портала: TTL у снимка 30 минут, и снятый около
 * полуночи снимок не должен отдаваться дайджесту следующего дня.
 */
export const buildDigestOverdueKey = (
    date: IsoDate,
    usersKey: string,
): string => `${V}:overdue:${date}:${usersKey}`;

/**
 * Снимок «просрочено сейчас» по ВСЕМУ ростеру отделов продаж портала (его
 * собирает фоновое обновление; выборка человека берёт из него своих
 * сотрудников). От дня не зависит: это «сейчас», TTL — часы.
 */
export const buildDigestOverdueRosterKey = (): string => `${V}:overdue-roster`;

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

/**
 * Название и привязки CRM задачи для списка за числом (задачи дня из базы —
 * без текстов): только Redis, сутки; от дня не зависит.
 */
export const buildDigestTaskTextKey = (taskId: number): string =>
    `${V}:task-text:${taskId}`;

/**
 * Товарные строки сделки (названия товаров): id и момент DATE_MODIFY (мс) —
 * изменилась сделка — новый ключ; от дня не зависит.
 */
export const buildDigestProductRowsKey = (
    dealId: number,
    modifiedAt: number,
): string => `${V}:ref-rows:${dealId}:${modifiedAt}`;

/** Название компании (`co`), контакта (`c`) или лида (`l`); от дня не зависит. */
export const buildDigestEntityTitleKey = (kind: string, id: number): string =>
    `${V}:ref-title:${kind}:${id}`;

/** Конверт результата по выборке сотрудников. */
export const buildDigestResultKey = (date: IsoDate, usersKey: string): string =>
    `${V}:result:${date}:${usersKey}`;

/**
 * jobId генерации: точный запрос (портал, день, итоговый набор сотрудников)
 * — одинаковые запросы Bull схлопывает в один расчёт. «Пересчитать» при
 * идущей обычной задаче получает свою (хвост `:force` ставит
 * ReportJobScheduler).
 */
export const buildDigestJobId = (
    domain: string,
    date: IsoDate,
    usersKey: string,
): string => `digest:${V}:${domain}:${date}:${usersKey}`;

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
