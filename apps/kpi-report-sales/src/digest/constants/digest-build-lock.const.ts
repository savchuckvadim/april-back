/**
 * Замок «уже считается» тяжёлых общих частей дня дайджеста (события и план
 * дня, звонки, презентации, задачи дня, «просрочено»): одновременные
 * генерации одного дня (две выборки сотрудников, два зрителя) не читают
 * одну и ту же часть из Битрикса параллельно — второй расчёт ждёт кэш
 * части, пока её собирает первый.
 */

/** Префикс ключа замка в Redis: дальше домен и имя части (ключ её кэша). */
export const KPI_DIGEST_BUILD_LOCK_PREFIX = 'kpi-digest:build-lock' as const;

/**
 * TTL замка, мс. Пока сборка идёт, замок продлевается; замок упавшего
 * воркера освобождается сам не позже чем через TTL.
 */
export const KPI_DIGEST_BUILD_LOCK_TTL_MS = 60_000;

/** Продление замка, пока сборка части идёт, мс (треть TTL). */
export const KPI_DIGEST_BUILD_LOCK_RENEW_MS = 20_000;

/**
 * Сколько второй расчёт ждёт часть, которую уже собирает сосед, мс. Дольше —
 * читает сам (без замка): зависший сосед не держит дайджест бесконечно.
 */
export const KPI_DIGEST_BUILD_WAIT_MS = 90_000;

/** Как часто второй расчёт спрашивает замок, мс. */
export const KPI_DIGEST_BUILD_POLL_MS = 1_000;

/** Ожидание занятой части: предел и шаг опроса. */
export interface DigestBuildWait {
    waitMs: number;
    pollMs: number;
}

export const KPI_DIGEST_BUILD_WAIT: DigestBuildWait = {
    waitMs: KPI_DIGEST_BUILD_WAIT_MS,
    pollMs: KPI_DIGEST_BUILD_POLL_MS,
};
