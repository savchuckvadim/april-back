import { createInMemoryLockRedis } from '@lib/core/redis/testing/in-memory-lock-redis';
import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
} from '@lib/portal-lib/store/app-settings';
import { LeadRequestSlaScheduler } from '../sla/lead-request-sla.scheduler';

/**
 * Замок тика — 9 минут, а пауза ядра Битрикса при лимите времени метода — до
 * 10: без продления следующий тик пошёл бы рядом и передал бы те же заявки.
 */
const LOCK_KEY = 'lead-request:sla-lock';
const PAUSE_MS = 10 * 60_000;

describe('LeadRequestSlaScheduler: замок тика', () => {
    const enabledKey =
        PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.eventSales]
            .leadIntakeSlaEnabled.code;

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const setup = (runForDomain: jest.Mock) => {
        const redis = createInMemoryLockRedis();
        const scheduler = new LeadRequestSlaScheduler(
            { getClient: () => redis.client } as never,
            { runForDomain } as never,
            {
                listByAppCode: () =>
                    Promise.resolve([
                        {
                            domain: 'a.bitrix24.ru',
                            settings: { [enabledKey]: true },
                        },
                    ]),
                resolve: () =>
                    Promise.resolve({
                        leadIntakeSlaEnabled: true,
                        leadIntakeSlaMinutes: 60,
                    }),
            } as never,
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
