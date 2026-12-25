import { randomUUID } from 'crypto';
import type { Logger } from '@nestjs/common';
import type Redis from 'ioredis';

/**
 * Замок в Redis, который продлевается, пока работа жива.
 *
 * Зачем: ядро Битрикса ждёт сброса лимита времени метода до 10 минут
 * (core/operation-limit), а замки короче. Истёк замок посреди паузы — вторая
 * такая же работа пошла бы параллельно: дубли сделок и задач. Удлинить срок
 * нельзя: упавший процесс держал бы замок всё это время. Поэтому срок
 * остаётся коротким, а живая работа его продлевает.
 */

/** Дольше замок не продлевается: зависшая работа не держит его вечно. */
export const REDIS_LOCK_MAX_LIFE_MS = 30 * 60_000;

/** Реже замок не продлевается, даже если срок у него длинный. */
const REDIS_LOCK_MAX_RENEW_EVERY_MS = 30_000;

/** Как часто продлевать замок со сроком ttlMs: четыре попытки на срок. */
export const redisLockRenewEveryMs = (ttlMs: number): number =>
    Math.min(REDIS_LOCK_MAX_RENEW_EVERY_MS, Math.max(1, Math.floor(ttlMs / 4)));

/** Снять замок, только если в нём наш токен. */
export const REDIS_LOCK_RELEASE_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] then " +
    "return redis.call('del', KEYS[1]) else return 0 end";

/** Продлить замок, только если в нём наш токен. */
export const REDIS_LOCK_RENEW_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] then " +
    "return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";

/**
 * То же, но пропавший ключ ставится заново: см.
 * {@link RedisLockOptions.restoreMissing}. Чужой токен не трогает.
 */
export const REDIS_LOCK_RENEW_OR_RESTORE_SCRIPT =
    "local current = redis.call('get', KEYS[1]) " +
    "if current == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) end " +
    'if current then return 0 end ' +
    "redis.call('set', KEYS[1], ARGV[1], 'PX', ARGV[2]) return 1";

export type RedisLockClient = Pick<Redis, 'set' | 'eval'>;

export interface RedisLockOptions {
    key: string;
    /** Срок без продления: столько замок живёт после падения процесса. */
    ttlMs: number;
    logger: Pick<Logger, 'warn'>;
    /**
     * Ключ пропал, а чужого токена в нём нет — поставить его заново. Для
     * замков, которые прошлая версия снимала простым DEL без токена: во время
     * выкладки её экземпляр мог удалить наш замок. По умолчанию пропавший
     * замок считается потерянным.
     */
    restoreMissing?: boolean;
}

/** Взятый замок: продлевается сам, снимается только своим токеном. */
export interface HeldRedisLock {
    readonly key: string;
    readonly token: string;
    /** Остановить продление и снять замок; звать в finally. Не бросает. */
    release(): Promise<void>;
}

export interface RenewalOptions {
    everyMs: number;
    /**
     * Одно продление; `leftMs` — сколько осталось до предела общей жизни.
     * false — продлевать больше нечего. Ошибка — попробуем в следующий раз.
     */
    renew: (leftMs: number) => Promise<boolean>;
    onError: (error: Error) => void;
    /** Общая жизнь вышла: продление прекращено. */
    onMaxLife: () => void;
}

/**
 * Звать `renew` по таймеру, пока работа жива, но не дольше
 * {@link REDIS_LOCK_MAX_LIFE_MS}. Таймер не держит процесс. Возвращает
 * остановку — её зовут в finally работы.
 */
export const startRenewal = (options: RenewalOptions): (() => void) => {
    const deadline = Date.now() + REDIS_LOCK_MAX_LIFE_MS;
    const tick = async (): Promise<void> => {
        const leftMs = deadline - Date.now();
        if (leftMs <= 0) {
            clearInterval(timer);
            options.onMaxLife();
            return;
        }
        try {
            if (!(await options.renew(leftMs))) clearInterval(timer);
        } catch (error) {
            options.onError(error as Error);
        }
    };
    const timer = setInterval(() => void tick(), options.everyMs);
    timer.unref();
    return () => clearInterval(timer);
};

/**
 * Продлевать уже взятый замок с токеном `token` до `release`. Замок ушёл к
 * другому (или пропал) — предупреждение и конец продления: работу посреди
 * не остановить, но след о возможной параллельной работе останется.
 */
export const holdRedisLock = (
    redis: RedisLockClient,
    options: RedisLockOptions & { token: string },
): HeldRedisLock => {
    const { key, token, ttlMs, logger } = options;
    const script = options.restoreMissing
        ? REDIS_LOCK_RENEW_OR_RESTORE_SCRIPT
        : REDIS_LOCK_RENEW_SCRIPT;
    let released = false;
    const stop = startRenewal({
        everyMs: redisLockRenewEveryMs(ttlMs),
        renew: async leftMs => {
            const ttl = String(Math.min(ttlMs, leftMs));
            const renewed = await redis.eval(script, 1, key, token, ttl);
            if (Number(renewed) === 1 || released) return true;
            logger.warn(
                `замок ${key} уже не наш — возможна параллельная работа`,
            );
            return false;
        },
        onError: error =>
            logger.warn(`замок ${key} не продлён: ${error.message}`),
        onMaxLife: () =>
            logger.warn(
                `замок ${key} держится дольше ${REDIS_LOCK_MAX_LIFE_MS / 60_000} минут — больше не продлеваем`,
            ),
    });
    return {
        key,
        token,
        release: async () => {
            if (released) return;
            released = true;
            stop();
            try {
                await redis.eval(REDIS_LOCK_RELEASE_SCRIPT, 1, key, token);
            } catch (error) {
                // Работа уже сделана — не роняем её: замок истечёт сам.
                logger.warn(
                    `замок ${key} не снят: ${(error as Error).message}`,
                );
            }
        },
    };
};

/**
 * Взять замок и продлевать его, пока не снимут; занят — null. Сбой Redis —
 * исключение: работать ли без замка, решает вызывающий.
 */
export const acquireRedisLock = async (
    redis: RedisLockClient,
    options: RedisLockOptions,
): Promise<HeldRedisLock | null> => {
    const token = randomUUID();
    const taken = await redis.set(
        options.key,
        token,
        'PX',
        options.ttlMs,
        'NX',
    );
    return taken === 'OK' ? holdRedisLock(redis, { ...options, token }) : null;
};
