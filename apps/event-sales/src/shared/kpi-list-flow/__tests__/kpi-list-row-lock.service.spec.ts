import type { RedisService } from '@lib/core/redis/redis.service';
import { KpiListRowLock } from '../services/kpi-list-row-lock.service';
import { SideFlowKpiRowBinderService } from '../../side-flow/side-flow-kpi-row-binder.service';
import type { FlowBitrix } from '../../side-flow/side-flow.types';

/**
 * Замок строки KPI/истории: «прочитать целиком → переписать целиком» у
 * дописки ссылок смартов и «Изменить признаки» не перекрываются.
 */
class FakeRedis {
    readonly store = new Map<string, string>();
    down = false;

    getClient() {
        return {
            set: (key: string, value: string) => {
                if (this.down) return Promise.reject(new Error('redis down'));
                if (this.store.has(key)) return Promise.resolve(null);
                this.store.set(key, value);
                return Promise.resolve('OK');
            },
            get: (key: string) => Promise.resolve(this.store.get(key) ?? null),
            del: (key: string) => {
                this.store.delete(key);
                return Promise.resolve(1);
            },
        };
    }
}

const ROW = { iblockId: 21, elementId: 900 };

describe('KpiListRowLock', () => {
    const make = () => {
        const redis = new FakeRedis();
        return {
            redis,
            lock: new KpiListRowLock(redis as unknown as RedisService),
        };
    };

    it('занимает строки и снимает свои', async () => {
        const { lock, redis } = make();

        const lease = await lock.acquire('d', [
            ROW,
            { iblockId: 22, elementId: 901 },
        ]);

        expect([...redis.store.keys()]).toEqual([
            'kpi-list-row:lock:d:21:900',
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

    it('чужой замок не снимает', async () => {
        const { lock, redis } = make();
        const lease = await lock.acquire('d', [ROW]);
        redis.store.set('kpi-list-row:lock:d:21:900', 'перехвачен');

        await lease?.release();

        expect(redis.store.get('kpi-list-row:lock:d:21:900')).toBe(
            'перехвачен',
        );
    });

    it('Redis недоступен — пишем без замка', async () => {
        const { lock, redis } = make();
        redis.down = true;

        const lease = await lock.acquire('d', [ROW]);

        expect(lease).not.toBeNull();
        await expect(lease?.release()).resolves.toBeUndefined();
    });
});

describe('SideFlowKpiRowBinderService под замком строки', () => {
    it('строку правят — ссылку не пишем, чужую правку не затираем', async () => {
        const redis = new FakeRedis();
        redis.store.set('kpi-list-row:lock:d:21:900', 'правка признаков');
        const lock = new KpiListRowLock(redis as unknown as RedisService);
        jest.spyOn(lock, 'acquire').mockResolvedValue(null);
        const update = jest.fn();
        const bitrix = {
            api: { domain: 'd' },
            listItem: { get: jest.fn(), update },
        } as unknown as FlowBitrix;

        await new SideFlowKpiRowBinderService(lock).append(
            bitrix,
            [{ ...ROW, crmFieldId: 'PROPERTY_77' }],
            1060,
            15,
        );

        expect(update).not.toHaveBeenCalled();
    });

    it('строка свободна — читает и пишет под замком, замок снят', async () => {
        const redis = new FakeRedis();
        const lock = new KpiListRowLock(redis as unknown as RedisService);
        const update = jest.fn().mockResolvedValue(true);
        const bitrix = {
            api: { domain: 'd' },
            listItem: {
                get: jest.fn().mockResolvedValue({
                    result: [{ ID: '900', NAME: 'Звонок', PROPERTY_77: {} }],
                }),
                update,
            },
        } as unknown as FlowBitrix;

        await new SideFlowKpiRowBinderService(lock).append(
            bitrix,
            [{ ...ROW, crmFieldId: 'PROPERTY_77' }],
            1060,
            15,
        );

        expect(update).toHaveBeenCalledTimes(1);
        expect(redis.store.size).toBe(0);
    });
});
