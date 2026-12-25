import { createInMemoryLockRedis } from '@lib/core/redis/testing/in-memory-lock-redis';
import {
    SALES_HOOK_DEDUPE_TTL_SECONDS,
    SALES_HOOK_LOCK_TTL_MS,
} from '../constants/sales-hook.const';
import { SalesHookIdempotencyService } from '../services/sales-hook-idempotency.service';
import { EnumSalesHookCode } from '../constants/sales-hook-code.enum';

describe('SalesHookIdempotencyService', () => {
    const makeService = () => {
        const redis = createInMemoryLockRedis();
        const redisService = { getClient: () => redis.client };
        const cacheGet = jest.fn().mockResolvedValue(null);
        const cacheSet = jest.fn().mockResolvedValue({});
        const appCache = { get: cacheGet, set: cacheSet };
        const service = new SalesHookIdempotencyService(
            redisService as never,
            appCache as never,
        );
        return { service, redis, cacheGet, cacheSet };
    };

    it('fingerprint детерминирован и не зависит от порядка ключей параметров', () => {
        const { service } = makeService();
        const a = service.fingerprint(
            EnumSalesHookCode.LEAD_TO_WORK,
            'lead:42',
            { taskMode: 'move', isXo: 'N' },
        );
        const b = service.fingerprint(
            EnumSalesHookCode.LEAD_TO_WORK,
            'lead:42',
            { isXo: 'N', taskMode: 'move' },
        );
        expect(a).toBe(b);
    });

    it('fingerprint различает хуки, сущности и параметры', () => {
        const { service } = makeService();
        const base = service.fingerprint(
            EnumSalesHookCode.LEAD_TO_WORK,
            'lead:42',
            { isXo: 'N' },
        );
        expect(
            service.fingerprint(EnumSalesHookCode.REJECT_BUFFER, 'lead:42', {
                isXo: 'N',
            }),
        ).not.toBe(base);
        expect(
            service.fingerprint(EnumSalesHookCode.LEAD_TO_WORK, 'lead:43', {
                isXo: 'N',
            }),
        ).not.toBe(base);
        expect(
            service.fingerprint(EnumSalesHookCode.LEAD_TO_WORK, 'lead:42', {
                isXo: 'Y',
            }),
        ).not.toBe(base);
    });

    describe('замок сущностей', () => {
        const DOMAIN = 'example.bitrix24.ru';
        const HOOK = EnumSalesHookCode.LEAD_TO_WORK;
        const keyOf = (entityKey: string) =>
            `sales_hook_lock:${DOMAIN}:${HOOK}:${entityKey}`;

        it('взят на каждую сущность, повторно не берётся, снимается весь', async () => {
            const { service, redis } = makeService();

            const lock = await service.lockEntities(DOMAIN, HOOK, [
                'lead:42',
                'lead:43',
            ]);
            expect(redis.valueOf(keyOf('lead:42'))).not.toBeNull();
            expect(redis.valueOf(keyOf('lead:43'))).not.toBeNull();
            expect(
                await service.lockEntities(DOMAIN, HOOK, ['lead:43']),
            ).toBeNull();

            await lock?.release();
            expect(redis.valueOf(keyOf('lead:42'))).toBeNull();
            expect(redis.valueOf(keyOf('lead:43'))).toBeNull();
        });

        it('одна сущность занята — остальные не остаются запертыми', async () => {
            const { service, redis } = makeService();
            redis.put(keyOf('lead:43'), 'other', SALES_HOOK_LOCK_TTL_MS);

            const lock = await service.lockEntities(DOMAIN, HOOK, [
                'lead:43',
                'lead:42',
            ]);

            expect(lock).toBeNull();
            expect(redis.valueOf(keyOf('lead:42'))).toBeNull();
            expect(redis.valueOf(keyOf('lead:43'))).toBe('other');
        });

        it('повтор сущности в пачке сам себя не запирает', async () => {
            const { service } = makeService();
            const lock = await service.lockEntities(DOMAIN, HOOK, [
                'lead:42',
                'lead:42',
            ]);
            expect(lock).not.toBeNull();
            await lock?.release();
        });
    });

    it('seen-маркер пишется с operationId и читается обратно', async () => {
        const { service, cacheGet, cacheSet } = makeService();
        await service.markSeen('example.bitrix24.ru', 'fp1', 'op-1');
        expect(cacheSet).toHaveBeenCalledWith(
            expect.objectContaining({
                key: 'seen:fp1',
                data: { operationId: 'op-1', at: expect.any(Number) as number },
            }),
        );

        cacheGet.mockResolvedValueOnce({ operationId: 'op-1', at: Date.now() });
        await expect(
            service.getSeen('example.bitrix24.ru', 'fp1'),
        ).resolves.toEqual({ operationId: 'op-1', recent: true });
    });

    it('маркер старше окна повтора — не недавний, а прошлой версии (без времени) — недавний', async () => {
        const { service, cacheGet } = makeService();
        cacheGet.mockResolvedValueOnce({
            operationId: 'op-1',
            at: Date.now() - SALES_HOOK_DEDUPE_TTL_SECONDS * 1000,
        });
        await expect(
            service.getSeen('example.bitrix24.ru', 'fp1'),
        ).resolves.toEqual({ operationId: 'op-1', recent: false });

        cacheGet.mockResolvedValueOnce({ operationId: 'op-1' });
        await expect(
            service.getSeen('example.bitrix24.ru', 'fp1'),
        ).resolves.toEqual({ operationId: 'op-1', recent: true });
    });
});
