import { hostname } from 'node:os';
import Redis from 'ioredis';

/**
 * Один запуск крона на всю систему (отказоустойчивая схема, infra/ha).
 *
 * Кроны одного приложения работают на трёх узлах сразу и срабатывают по одному
 * расписанию. Кто первым поставил в Redis ключ «крон + минута запуска», тот и
 * выполняет; остальные пропускают. Ведущего узла нет: если узел умер, тик не
 * теряется — его выполнит любой живой.
 */

/** Флаг: 'true' — включено. Пусто — кроны работают как раньше, на каждом процессе. */
export const CRON_ONCE_PER_CLUSTER_ENV = 'CRON_ONCE_PER_CLUSTER';

/**
 * Сколько живёт ключ запуска. Меньше минуты — чтобы не мешать кронам «каждую
 * минуту»; с запасом больше разницы часов между узлами (NTP — миллисекунды).
 */
export const CRON_RUN_CLAIM_TTL_SEC = 50;

export const CRON_RUN_CLAIM = {
    /** Запуск наш — выполняем */
    CLAIMED: 'claimed',
    /** Этот запуск уже взял другой узел */
    TAKEN: 'taken',
    /** Redis недоступен или не подключён — не понять, выполнил ли запуск кто-то ещё */
    UNAVAILABLE: 'unavailable',
} as const;

export type CronRunClaim = (typeof CRON_RUN_CLAIM)[keyof typeof CRON_RUN_CLAIM];

type RedisSource = () => Redis;

let redisSource: RedisSource | null = null;

/**
 * Клиент Redis для захвата запусков. Регистрирует RedisService при создании:
 * декоратору крона DI недоступен. null — сбросить (тесты).
 */
export const registerCronClaimRedis = (source: RedisSource | null): void => {
    redisSource = source;
};

export const isCronOncePerClusterEnabled = (): boolean =>
    process.env[CRON_ONCE_PER_CLUSTER_ENV] === 'true';

/** Минута запуска по UTC: узлы, сработавшие по одному расписанию, получают одну и ту же. */
export const cronRunMinute = (now: Date): string =>
    now.toISOString().slice(0, 16);

export const cronRunKey = (name: string, now: Date): string =>
    `cron:once:${name}:${cronRunMinute(now)}`;

/** Взять запуск крона name в текущую минуту. */
export async function claimCronRun(
    name: string,
    now: Date = new Date(),
): Promise<CronRunClaim> {
    if (!redisSource) {
        return CRON_RUN_CLAIM.UNAVAILABLE;
    }
    try {
        const owner = process.env.NODE_ID || hostname();
        const claimed = await redisSource().set(
            cronRunKey(name, now),
            owner,
            'EX',
            CRON_RUN_CLAIM_TTL_SEC,
            'NX',
        );
        return claimed === 'OK' ? CRON_RUN_CLAIM.CLAIMED : CRON_RUN_CLAIM.TAKEN;
    } catch {
        return CRON_RUN_CLAIM.UNAVAILABLE;
    }
}
