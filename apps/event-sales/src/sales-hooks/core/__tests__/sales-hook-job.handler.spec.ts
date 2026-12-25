import { Job } from 'bull';
import { createInMemoryLockRedis } from '@lib/core/redis/testing/in-memory-lock-redis';
import { REDIS_LOCK_MAX_LIFE_MS } from '@lib/core/redis/redis-lock';
import { canWaitLong, getCallContext } from '@lib/core/call-context';
import { SalesHookJobHandler } from '../queue/sales-hook-job.handler';
import { SalesHookIdempotencyService } from '../services/sales-hook-idempotency.service';
import { EnumSalesHookCode } from '../constants/sales-hook-code.enum';
import {
    EnumSalesHookSource,
    SalesHookJobData,
} from '../contracts/sales-hook-job.type';
import {
    SALES_HOOK_BUSY_ERROR,
    SALES_HOOK_LOCK_RETRY_DELAY_MS,
    SALES_HOOK_LOCK_TTL_MS,
    SALES_HOOK_MAX_LOCK_RETRIES,
} from '../constants/sales-hook.const';

/**
 * Метод Битрикса занят — операция хука ждёт сброса до 10 минут. Замок
 * сущности — 2 минуты без продления: вторая такая же операция раньше пошла
 * бы рядом и завела бы вторую сделку или задачу.
 */
const PAUSE_MS = 10 * 60_000;
const LOCK_KEY = 'sales_hook_lock:a.bitrix24.ru:transfer-work:deal:42';

describe('SalesHookJobHandler', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const data = (over: Partial<SalesHookJobData> = {}): SalesHookJobData => ({
        hook: EnumSalesHookCode.TRANSFER_WORK,
        domain: 'a.bitrix24.ru',
        operationId: 'op-1',
        source: EnumSalesHookSource.FRAME,
        entityKeys: ['deal:42'],
        managerAction: true,
        items: [{ dealId: 42 }],
        ...over,
    });

    const setup = (run: jest.Mock = jest.fn().mockResolvedValue(undefined)) => {
        const redis = createInMemoryLockRedis();
        const reject = jest.fn().mockResolvedValue(undefined);
        const add = jest.fn().mockResolvedValue(undefined);
        const handler = new SalesHookJobHandler(
            { run, reject } as never,
            new SalesHookIdempotencyService(
                { getClient: () => redis.client } as never,
                {} as never,
            ),
        );
        const handle = (over?: Partial<SalesHookJobData>) =>
            handler.handle({
                name: 'sales-hook-transfer-work',
                data: data(over),
                queue: { add },
            } as unknown as Job<SalesHookJobData>);
        return { redis, run, reject, add, handle };
    };

    /** Операция, которая ждёт сброса лимита метода. */
    const paused = () =>
        jest.fn(
            () => new Promise<void>(resolve => setTimeout(resolve, PAUSE_MS)),
        );

    it('вторая такая же операция во время паузы не начинается, а ждёт очереди', async () => {
        const { run, add, handle } = setup(paused());
        const first = handle();
        await jest.advanceTimersByTimeAsync(PAUSE_MS - 1);

        await handle({ operationId: 'op-2' });

        expect(run).toHaveBeenCalledTimes(1);
        expect(add).toHaveBeenCalledWith(
            'sales-hook-transfer-work',
            expect.objectContaining({ operationId: 'op-2', lockRetries: 1 }),
            expect.objectContaining({ delay: SALES_HOOK_LOCK_RETRY_DELAY_MS }),
        );

        await jest.advanceTimersByTimeAsync(1);
        await first;
        await Promise.all([
            handle({ operationId: 'op-2', lockRetries: 1 }),
            jest.advanceTimersByTimeAsync(PAUSE_MS),
        ]);
        expect(run).toHaveBeenCalledTimes(2);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('другая сущность чужой паузы не ждёт', async () => {
        const { run, handle } = setup(paused());
        void handle();
        void handle({ operationId: 'op-2', entityKeys: ['deal:43'] });
        await jest.advanceTimersByTimeAsync(PAUSE_MS);
        expect(run).toHaveBeenCalledTimes(2);
    });

    it('упавшая операция сущность освобождает', async () => {
        const { redis, handle } = setup(
            jest.fn().mockRejectedValue(new Error('Битрикс недоступен')),
        );
        await expect(handle()).rejects.toThrow('Битрикс недоступен');
        expect(redis.valueOf(LOCK_KEY)).toBeNull();
        expect(jest.getTimerCount()).toBe(0);
    });

    it('перекладки длиннее самой долгой жизни чужого замка', () => {
        expect(
            SALES_HOOK_MAX_LOCK_RETRIES * SALES_HOOK_LOCK_RETRY_DELAY_MS,
        ).toBeGreaterThan(REDIS_LOCK_MAX_LIFE_MS + SALES_HOOK_LOCK_TTL_MS);
    });

    it('перекладки исчерпаны — операция помечается ошибкой, а не теряется молча', async () => {
        const { redis, run, reject, add, handle } = setup();
        redis.put(LOCK_KEY, 'other', SALES_HOOK_LOCK_TTL_MS);

        await handle({ lockRetries: SALES_HOOK_MAX_LOCK_RETRIES });

        expect(run).not.toHaveBeenCalled();
        expect(add).not.toHaveBeenCalled();
        expect(reject).toHaveBeenCalledWith(
            expect.objectContaining({ operationId: 'op-1' }),
            SALES_HOOK_BUSY_ERROR,
        );
    });

    it('Redis недоступен — операция выполняется без замка', async () => {
        const { redis, run, handle } = setup();
        redis.fail(true);
        await handle();
        expect(run).toHaveBeenCalledTimes(1);
    });

    it('джоб прошлой версии (без сущностей) выполняется как раньше', async () => {
        const { run, handle } = setup();
        await handle({ entityKeys: undefined, managerAction: undefined });
        expect(run).toHaveBeenCalledTimes(1);
    });

    describe('признак действия менеджера', () => {
        const contextOf = async (managerAction: boolean) => {
            const seen: { marked?: boolean; waitsLong: boolean }[] = [];
            const { handle } = setup(
                jest.fn(() => {
                    seen.push({
                        marked: getCallContext().managerAction,
                        waitsLong: canWaitLong(),
                    });
                    return Promise.resolve();
                }),
            );
            await handle({ managerAction });
            return seen[0];
        };

        it('кнопка: впереди фона и ждёт занятый метод', async () => {
            expect(await contextOf(true)).toEqual({
                marked: true,
                waitsLong: true,
            });
        });

        it('крон: остаётся фоном', async () => {
            expect(await contextOf(false)).toEqual({
                marked: undefined,
                waitsLong: true,
            });
        });
    });
});
