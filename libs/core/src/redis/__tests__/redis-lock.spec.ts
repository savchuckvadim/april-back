import {
    acquireRedisLock,
    holdRedisLock,
    REDIS_LOCK_MAX_LIFE_MS,
    redisLockRenewEveryMs,
} from '../redis-lock';
import { createInMemoryLockRedis } from '../testing/in-memory-lock-redis';

/**
 * Замок продлевается, пока работа жива. Срок у замка — 2 минуты, а пауза
 * ядра Битрикса при лимите времени метода — до 10: без продления вторая
 * такая же работа пошла бы параллельно.
 */
const KEY = 'test:lock';
const TTL_MS = 120_000;
const PAUSE_MS = 10 * 60_000;

describe('redis-lock: замок с продлением', () => {
    const logger = { warn: jest.fn() };

    beforeEach(() => {
        jest.useFakeTimers();
        logger.warn.mockClear();
    });
    afterEach(() => jest.useRealTimers());

    const setup = () => {
        const redis = createInMemoryLockRedis();
        const acquire = (restoreMissing = false) =>
            acquireRedisLock(redis.client, {
                key: KEY,
                ttlMs: TTL_MS,
                logger,
                restoreMissing,
            });
        return { redis, acquire };
    };

    it('работа дольше срока держит замок: второй его не берёт', async () => {
        const { acquire } = setup();
        const held = await acquire();

        await jest.advanceTimersByTimeAsync(PAUSE_MS);

        expect(held).not.toBeNull();
        expect(await acquire()).toBeNull();
        await held?.release();
    });

    it('снятый замок свободен сразу и больше не продлевается', async () => {
        const { redis, acquire } = setup();
        const first = await acquire();
        await first?.release();

        const second = await acquire();
        await jest.advanceTimersByTimeAsync(PAUSE_MS);

        expect(redis.valueOf(KEY)).toBe(second?.token);
        expect(jest.getTimerCount()).toBe(1);
        await second?.release();
        expect(jest.getTimerCount()).toBe(0);
    });

    it('процесс упал: продлевать некому, замок отпускает через срок', async () => {
        const { redis, acquire } = setup();
        await acquire();
        jest.clearAllTimers();

        await jest.advanceTimersByTimeAsync(TTL_MS - 1);
        expect(await acquire()).toBeNull();
        await jest.advanceTimersByTimeAsync(1);

        expect(redis.valueOf(KEY)).toBeNull();
        expect(await acquire()).not.toBeNull();
    });

    it('чужой токен не продлевается и не снимается', async () => {
        const { redis, acquire } = setup();
        const held = await acquire();
        redis.put(KEY, 'other', TTL_MS);

        await jest.advanceTimersByTimeAsync(TTL_MS - 1);
        expect(redis.valueOf(KEY)).toBe('other');
        await held?.release();
        expect(redis.valueOf(KEY)).toBe('other');
        await jest.advanceTimersByTimeAsync(1);

        expect(redis.valueOf(KEY)).toBeNull();
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(
            expect.stringContaining('уже не наш'),
        );
    });

    it('дольше 30 минут замок не продлевается', async () => {
        const { redis, acquire } = setup();
        await acquire();

        await jest.advanceTimersByTimeAsync(REDIS_LOCK_MAX_LIFE_MS - 1);
        expect(redis.valueOf(KEY)).not.toBeNull();
        await jest.advanceTimersByTimeAsync(1);

        expect(redis.valueOf(KEY)).toBeNull();
        expect(jest.getTimerCount()).toBe(0);
        expect(logger.warn).toHaveBeenCalledWith(
            expect.stringContaining('дольше 30 минут'),
        );
    });

    it('сбой Redis при продлении: следующая попытка удерживает замок', async () => {
        const { redis, acquire } = setup();
        const held = await acquire();
        redis.fail(true);
        await jest.advanceTimersByTimeAsync(redisLockRenewEveryMs(TTL_MS) * 2);
        redis.fail(false);

        await jest.advanceTimersByTimeAsync(PAUSE_MS);

        expect(redis.valueOf(KEY)).toBe(held?.token);
        await held?.release();
    });

    it('сбой Redis при снятии работу не роняет', async () => {
        const { redis, acquire } = setup();
        const held = await acquire();
        redis.fail(true);

        await expect(held?.release()).resolves.toBeUndefined();
        expect(logger.warn).toHaveBeenCalledWith(
            expect.stringContaining('не снят'),
        );
    });

    it('сбой Redis при взятии виден вызывающему', async () => {
        const { redis, acquire } = setup();
        redis.fail(true);

        await expect(acquire()).rejects.toThrow('redis недоступен');
        expect(jest.getTimerCount()).toBe(0);
    });

    /*
     * Выкладка: прошлая версия крона снимает замок простым DEL, не глядя на
     * токен, и может удалить замок нового экземпляра.
     */
    describe('замок, который прошлая версия снимает без токена', () => {
        it('удалённый чужим DEL ставится заново', async () => {
            const { redis, acquire } = setup();
            const held = await acquire(true);
            redis.drop(KEY);

            await jest.advanceTimersByTimeAsync(redisLockRenewEveryMs(TTL_MS));

            expect(redis.valueOf(KEY)).toBe(held?.token);
            await held?.release();
            expect(redis.valueOf(KEY)).toBeNull();
        });

        it('занятый другим — не отбирается', async () => {
            const { redis, acquire } = setup();
            await acquire(true);
            redis.put(KEY, 'other', TTL_MS);

            await jest.advanceTimersByTimeAsync(redisLockRenewEveryMs(TTL_MS));

            expect(redis.valueOf(KEY)).toBe('other');
        });

        it('обычный замок, пропав, считается потерянным', async () => {
            const { redis, acquire } = setup();
            await acquire();
            redis.drop(KEY);

            await jest.advanceTimersByTimeAsync(PAUSE_MS);

            expect(redis.valueOf(KEY)).toBeNull();
            expect(logger.warn).toHaveBeenCalledTimes(1);
        });
    });

    it('уже взятый замок со своим токеном можно только продлевать', async () => {
        const { redis } = setup();
        redis.put(KEY, 'op-1@boot', TTL_MS);
        const held = holdRedisLock(redis.client, {
            key: KEY,
            token: 'op-1@boot',
            ttlMs: TTL_MS,
            logger,
        });

        await jest.advanceTimersByTimeAsync(PAUSE_MS);
        expect(redis.valueOf(KEY)).toBe('op-1@boot');

        await held.release();
        expect(redis.valueOf(KEY)).toBeNull();
    });

    it('короткий срок продлевается четырежды за срок, длинный — раз в 30 секунд', () => {
        expect(redisLockRenewEveryMs(60_000)).toBe(15_000);
        expect(redisLockRenewEveryMs(600_000)).toBe(30_000);
    });
});
