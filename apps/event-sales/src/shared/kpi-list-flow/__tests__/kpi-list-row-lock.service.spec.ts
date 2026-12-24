import {
    KPI_LIST_ROW_LOCK,
    KpiListRowLock,
    kpiListRowLockKey,
} from '../services/kpi-list-row-lock.service';
import { FakeLockRedis } from './kpi-list-row-lock.fixture';

/**
 * Замок строки KPI/истории: «прочитать целиком → переписать целиком» у
 * дописки ссылок смартов и «Изменить признаки» не перекрываются. Замок
 * продлевается, пока его держат, и перед записью проверяется (Lua-сравнение
 * токена); снимается только свой.
 */
const ROW = { iblockId: 21, elementId: 900 };
const KEY = 'kpi-list-row:lock:d:21:900';

describe('KpiListRowLock', () => {
    const make = () => {
        const redis = new FakeLockRedis();
        return { redis, lock: new KpiListRowLock(redis.asService()) };
    };

    it('занимает строки и снимает свои', async () => {
        const { lock, redis } = make();

        const lease = await lock.acquire('d', [
            ROW,
            { iblockId: 22, elementId: 901 },
        ]);

        expect([...redis.store.keys()]).toEqual([
            KEY,
            'kpi-list-row:lock:d:22:901',
        ]);
        await lease?.release();
        expect(redis.store.size).toBe(0);
    });

    it('строка занята дольше ожидания — null, свои занятые снимает', async () => {
        const { lock, redis } = make();
        redis.store.set('kpi-list-row:lock:d:22:901', 'чужой');

        const lease = await lock.acquire(
            'd',
            [ROW, { iblockId: 22, elementId: 901 }],
            0,
        );

        expect(lease).toBeNull();
        expect([...redis.store.entries()]).toEqual([
            ['kpi-list-row:lock:d:22:901', 'чужой'],
        ]);
    });

    it('проверка перед записью продлевает свой замок', async () => {
        const { lock, redis } = make();
        const lease = await lock.acquire('d', [ROW]);
        redis.ttls.set(KEY, 1);

        expect(await lease?.isHeld()).toBe(true);
        expect(redis.ttls.get(KEY)).toBe(KPI_LIST_ROW_LOCK.ttlMs);
        await lease?.release();
    });

    it('замок истёк или перехвачен — isHeld false, чужой не снимается', async () => {
        const { lock, redis } = make();
        const lease = await lock.acquire('d', [ROW]);
        redis.store.set(KEY, 'перехвачен');

        expect(await lease?.isHeld()).toBe(false);
        await lease?.release();
        expect(redis.store.get(KEY)).toBe('перехвачен');
    });

    it('продление по таймеру, пока держат', async () => {
        jest.useFakeTimers();
        try {
            const { lock, redis } = make();
            const lease = await lock.acquire('d', [ROW]);
            redis.ttls.set(KEY, 1);

            await jest.advanceTimersByTimeAsync(KPI_LIST_ROW_LOCK.renewMs);

            expect(redis.ttls.get(KEY)).toBe(KPI_LIST_ROW_LOCK.ttlMs);
            await lease?.release();
        } finally {
            jest.useRealTimers();
        }
    });

    it('сбой Redis при продлении — не потеря: после него замок снова наш', async () => {
        jest.useFakeTimers();
        try {
            const { lock, redis } = make();
            const lease = await lock.acquire('d', [ROW]);
            redis.down = true;
            await jest.advanceTimersByTimeAsync(KPI_LIST_ROW_LOCK.renewMs);
            redis.down = false;

            expect(await lease?.isHeld()).toBe(true);
            await lease?.release();
        } finally {
            jest.useRealTimers();
        }
    });

    it('Redis недоступен при проверке перед записью — считаем замок нашим', async () => {
        const { lock, redis } = make();
        const lease = await lock.acquire('d', [ROW]);
        redis.down = true;

        expect(await lease?.isHeld()).toBe(true);
        redis.down = false;
        await lease?.release();
    });

    it('токена нет — потеря окончательна, даже если Redis потом отвечает', async () => {
        const { lock, redis } = make();
        const lease = await lock.acquire('d', [ROW]);
        redis.store.set(KEY, 'перехвачен');

        expect(await lease?.isHeld()).toBe(false);
        redis.store.delete(KEY);
        expect(await lease?.isHeld()).toBe(false);
    });

    it('Redis недоступен — пишем без замка', async () => {
        const { lock, redis } = make();
        redis.down = true;

        const lease = await lock.acquire('d', [ROW]);

        expect(lease).not.toBeNull();
        expect(await lease?.isHeld()).toBe(true);
        await expect(lease?.release()).resolves.toBeUndefined();
    });

    it('домен в ключе — одна форма у всех держателей', async () => {
        expect(kpiListRowLockKey(' Alfacentr.Bitrix24.RU ', ROW)).toBe(
            kpiListRowLockKey('alfacentr.bitrix24.ru', ROW),
        );
        const { lock } = make();
        const lease = await lock.acquire('Alfacentr.Bitrix24.ru', [ROW]);

        expect(
            await lock.acquire('alfacentr.bitrix24.ru', [ROW], 0),
        ).toBeNull();
        await lease?.release();
    });
});
