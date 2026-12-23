/**
 * Замер этапов генерации дайджеста: секундомер и строка журнала (одна на
 * генерацию) — по ней решается, что делать с медленными этапами.
 * Чистые функции.
 */
import { createHash } from 'node:crypto';
import { buildReportUsersKey } from '../../report';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import {
    KPI_DIGEST_LOG_TAG,
    KPI_DIGEST_RUN_KINDS,
} from '../constants/digest.const';
import type {
    DigestRunInfo,
    DigestTasksStats,
    DigestTimings,
} from '../types/digest-timings.type';
import { requestedUsers } from './digest-assemble.util';

/** Длина короткого хэша выборки в журнале (hex). */
const USERS_HASH_LENGTH = 8;

/** Секундомер: вызов отдаёт мс с момента запуска. */
export function stopwatch(): () => number {
    const startedAt = Date.now();
    return () => Date.now() - startedAt;
}

/** Нулевые счётчики задач дня. */
export const emptyDigestTasksStats = (): DigestTasksStats => ({
    tasks: 0,
    history: 0,
});

/** Запомнить, откуда собраны партиции (несколько сборок — через запятую). */
export function addDigestTasksSource(
    stats: DigestTasksStats,
    source: string,
): void {
    const known = stats.source ? stats.source.split(', ') : [];
    if (!known.includes(source)) stats.source = [...known, source].join(', ');
}

/** Короткий хэш итогового набора сотрудников (usersKey) для журнала. */
export const digestUsersHash = (usersKey: string): string =>
    createHash('sha1')
        .update(usersKey)
        .digest('hex')
        .slice(0, USERS_HASH_LENGTH);

/**
 * Запуск по запросу: выборка (без дублей и мусора — как в usersKey), её
 * хэш, «Пересчитать», попытка задачи очереди.
 */
export function digestRunOf(
    departament: readonly BXUserDto[],
    force: boolean,
    attempt = 1,
): DigestRunInfo {
    return {
        users: requestedUsers(departament).length,
        usersHash: digestUsersHash(
            buildReportUsersKey(departament.map(user => user.ID)),
        ),
        force,
        attempt,
    };
}

/**
 * Запуск: «выборка N (хэш X)[, в задачах M], запуск обычный|«Пересчитать»
 * [, попытка K]».
 */
export function formatDigestRun(run: DigestRunInfo): string {
    return (
        `выборка ${run.users} (хэш ${run.usersHash})` +
        (run.tasksUsers === undefined ? '' : `, в задачах ${run.tasksUsers}`) +
        `, запуск ${run.force ? KPI_DIGEST_RUN_KINDS.force : KPI_DIGEST_RUN_KINDS.normal}` +
        (run.attempt > 1 ? `, попытка ${run.attempt}` : '')
    );
}

/**
 * Строка замера: «[digest] <портал> <день>: записи N мс (источник),
 * звонки N мс (источник), задачи N мс (задач K, история M[, база|Битрикс]),
 * просрочки N мс[ (база|Битрикс|кэш)], презентации N мс, всего N мс[;
 * запуск — см. formatDigestRun]».
 */
/**
 * Сборка презентаций: « (обращений K, из кэша M)»; из кэша партиции — пусто;
 * по требованию не считались — « (по требованию — не считались)».
 */
const presentationsNote = (timings: DigestTimings): string => {
    if (timings.presentationsDeferred) return ' (по требованию — не считались)';
    return timings.presentationsStats
        ? ` (обращений ${timings.presentationsStats.requests}, из кэша ${timings.presentationsStats.cached})`
        : '';
};

/** « готовая копия: из кэша K из N частей, возраст до M с» (нет данных — пусто). */
const copyNote = (timings: DigestTimings): string => {
    const { copy } = timings;
    if (!copy) return '';
    const age =
        copy.oldestAgeMs === null
            ? ''
            : `, возраст до ${Math.round(copy.oldestAgeMs / 1000)} с`;
    return `, готовая копия: из кэша ${copy.fromCache} из ${copy.parts} частей${age}`;
};

/** «, промежуточные ответы через A, B мс» (не было — пусто). */
const partialsNote = (timings: DigestTimings): string =>
    timings.partialsMs?.length
        ? `, промежуточные ответы через ${timings.partialsMs.join(', ')} мс`
        : '';

export function formatDigestTimings(
    domain: string,
    date: IsoDate,
    timings: DigestTimings,
    run?: DigestRunInfo,
): string {
    const { records, calls, tasks } = timings;
    return (
        `${KPI_DIGEST_LOG_TAG} ${domain} ${date}: ` +
        `записи ${records.ms} мс (${records.source}), ` +
        `звонки ${calls.ms} мс (${calls.source}), ` +
        `задачи ${tasks.ms} мс (задач ${tasks.tasks}, история ${tasks.history}` +
        `${tasks.source ? `, ${tasks.source}` : ''}), ` +
        `просрочки ${timings.overdueMs} мс` +
        `${timings.overdueSource ? ` (${timings.overdueSource})` : ''}, ` +
        `презентации ${timings.presentationsMs} мс${presentationsNote(timings)}, ` +
        `всего ${timings.totalMs} мс` +
        partialsNote(timings) +
        copyNote(timings) +
        (run ? `; ${formatDigestRun(run)}` : '')
    );
}
