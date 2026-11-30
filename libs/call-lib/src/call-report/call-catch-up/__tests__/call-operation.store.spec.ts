import type { RedisService } from '@lib/core/redis/redis.service';
import { CallOperationStore } from '../call-operation.store';
import {
    CALL_OPERATION_LOCK_TTL_SEC,
    CALL_OPERATION_TTL_SEC,
    callCatchUpLockKey,
    callOperationKey,
    queuedCallOperation,
} from '../call-operation.types';

/** Redis в памяти: SET с EX/NX, GET, EVAL «снять, если владелец». */
class FakeRedis {
    readonly values = new Map<string, string>();
    readonly ttl = new Map<string, number>();

    readonly set = jest.fn((key: string, value: string, ...args: unknown[]) => {
        if (args.includes('NX') && this.values.has(key)) {
            return Promise.resolve(null);
        }
        this.values.set(key, value);
        const ex = args.indexOf('EX');
        if (ex >= 0) this.ttl.set(key, Number(args[ex + 1]));
        return Promise.resolve('OK');
    });

    readonly get = jest.fn((key: string) =>
        Promise.resolve(this.values.get(key) ?? null),
    );

    readonly eval = jest.fn(
        (_script: string, _keys: number, key: string, owner: string) => {
            if (this.values.get(key) !== owner) return Promise.resolve(0);
            this.values.delete(key);
            return Promise.resolve(1);
        },
    );
}

const make = () => {
    const redis = new FakeRedis();
    const store = new CallOperationStore({
        getClient: () => redis,
    } as unknown as RedisService);
    return { redis, store };
};

const ID_A = '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f';
const ID_B = '1c0a2d0f-7a1f-4b6a-8a3c-1a8b9d2e4f50';
const DOMAIN = 'gsr.bitrix24.ru';

describe('CallOperationStore', () => {
    it('состояние пишется на сутки и читается обратно', async () => {
        const { store, redis } = make();
        const state = queuedCallOperation(
            { operationId: ID_A, kind: 'catch_up', domain: DOMAIN },
            new Date('2026-11-29T09:00:00.000Z'),
        );
        await store.write(state);
        expect(redis.ttl.get(callOperationKey(ID_A))).toBe(
            CALL_OPERATION_TTL_SEC,
        );
        expect(CALL_OPERATION_TTL_SEC).toBe(24 * 3600);
        await expect(store.read(ID_A)).resolves.toEqual(state);
    });

    it('нет такой операции — null', async () => {
        const { store } = make();
        await expect(store.read(ID_B)).resolves.toBeNull();
    });

    it('замок портала: первая операция берёт, вторая получает отказ с номером первой', async () => {
        const { store, redis } = make();
        await expect(store.acquireCatchUpLock(DOMAIN, ID_A)).resolves.toEqual({
            acquired: true,
        });
        expect(redis.ttl.get(callCatchUpLockKey(DOMAIN))).toBe(
            CALL_OPERATION_LOCK_TTL_SEC,
        );
        await expect(store.acquireCatchUpLock(DOMAIN, ID_B)).resolves.toEqual({
            acquired: false,
            holder: ID_A,
        });
    });

    it('замок разных порталов независим; домен без учёта регистра', async () => {
        const { store } = make();
        await store.acquireCatchUpLock(DOMAIN, ID_A);
        await expect(
            store.acquireCatchUpLock('other.bitrix24.ru', ID_B),
        ).resolves.toEqual({ acquired: true });
        await expect(
            store.acquireCatchUpLock('GSR.bitrix24.ru', ID_B),
        ).resolves.toMatchObject({ acquired: false });
    });

    it('снять замок может только его владелец', async () => {
        const { store, redis } = make();
        await store.acquireCatchUpLock(DOMAIN, ID_A);
        await store.releaseCatchUpLock(DOMAIN, ID_B);
        expect(redis.values.has(callCatchUpLockKey(DOMAIN))).toBe(true);
        await store.releaseCatchUpLock(DOMAIN, ID_A);
        expect(redis.values.has(callCatchUpLockKey(DOMAIN))).toBe(false);
        await expect(store.acquireCatchUpLock(DOMAIN, ID_B)).resolves.toEqual({
            acquired: true,
        });
    });
});
