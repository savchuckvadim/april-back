import { createInMemoryLockRedis } from '@lib/core/redis/testing/in-memory-lock-redis';
import { PLAN_MIRROR_LOCK_TTL_MS } from '../constants/plan-days.const';
import {
    PlanLockLostError,
    PlanLockService,
} from '../services/plan-lock.service';

/**
 * Замок планов — 5 минут, а один шаг под ним может ждать Битрикс до 10
 * (лимит времени метода): без продления внутри шага второй проход записал бы
 * те же поля параллельно.
 */
const KEY = 'kpi-plans:mirror-lock:a';
const PAUSE_MS = 10 * 60_000;

describe('PlanLockService', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const setup = () => {
        const redis = createInMemoryLockRedis();
        const locks = new PlanLockService({
            getClient: () => redis.client,
        } as never);
        return {
            redis,
            locks,
            acquire: () => locks.acquire(KEY, PLAN_MIRROR_LOCK_TTL_MS),
        };
    };

    it('шаг дольше срока держит замок, снятый — свободен и не продлевается', async () => {
        const { redis, locks, acquire } = setup();
        const lock = await acquire();
        if (!lock) throw new Error('замок не взят');

        await jest.advanceTimersByTimeAsync(PAUSE_MS);
        expect(await acquire()).toBeNull();
        await expect(
            locks.extendOrFail(lock, PLAN_MIRROR_LOCK_TTL_MS),
        ).resolves.toBeUndefined();

        await locks.release(lock);
        expect(redis.valueOf(KEY)).toBeNull();
        expect(jest.getTimerCount()).toBe(0);
    });

    it('замок ушёл к другому — работа прерывается, чужой замок цел', async () => {
        const { redis, locks, acquire } = setup();
        const lock = await acquire();
        if (!lock) throw new Error('замок не взят');
        redis.put(KEY, 'other', PLAN_MIRROR_LOCK_TTL_MS);

        await expect(
            locks.extendOrFail(lock, PLAN_MIRROR_LOCK_TTL_MS),
        ).rejects.toBeInstanceOf(PlanLockLostError);

        await locks.release(lock);
        expect(redis.valueOf(KEY)).toBe('other');
    });
});
