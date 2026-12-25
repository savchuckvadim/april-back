import { createInMemoryLockRedis } from '@lib/core/redis/testing/in-memory-lock-redis';
import { PozvonRescueScheduler } from '../rescue/pozvon-rescue.scheduler';

/**
 * Замок тика — 9 минут, а пауза ядра Битрикса при лимите времени метода — до
 * 10: без продления следующий тик досылал бы в прозвон те же карточки.
 */
const LOCK_KEY = 'event-sales:pozvon-rescue-lock';
const PAUSE_MS = 10 * 60_000;

describe('PozvonRescueScheduler: замок тика', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const setup = (runForDomain: jest.Mock) => {
        const redis = createInMemoryLockRedis();
        const scheduler = new PozvonRescueScheduler(
            { getClient: () => redis.client } as never,
            {
                rescueDomains: () => Promise.resolve(['a.bitrix24.ru']),
            } as never,
            { runForDomain } as never,
            { isWorkingTime: () => Promise.resolve(true) } as never,
        );
        return { redis, scheduler };
    };

    it('тик ждёт Битрикс 10 минут — следующий не начинается, после — может', async () => {
        const runForDomain = jest.fn(
            () =>
                new Promise(resolve =>
                    setTimeout(() => resolve({ warnings: [] }), PAUSE_MS),
                ),
        );
        const { redis, scheduler } = setup(runForDomain);

        const first = scheduler.tick();
        await jest.advanceTimersByTimeAsync(PAUSE_MS - 1);
        await scheduler.tick();
        expect(runForDomain).toHaveBeenCalledTimes(1);

        await jest.advanceTimersByTimeAsync(1);
        await first;
        expect(redis.valueOf(LOCK_KEY)).toBeNull();
        expect(jest.getTimerCount()).toBe(0);
    });

    it('замок другого экземпляра конец тика не снимает', async () => {
        const { redis, scheduler } = setup(
            jest.fn(() => {
                redis.put(LOCK_KEY, 'other', PAUSE_MS);
                return Promise.resolve({ warnings: [] });
            }),
        );

        await scheduler.tick();

        expect(redis.valueOf(LOCK_KEY)).toBe('other');
    });
});
