import type { IsoDate } from '../../shared/lib/month-segments.util';
import {
    isDigestRecountAfter,
    markDigestRecount,
} from '../lib/digest-recount-stamp.util';

const DATE = '2026-12-22' as IsoDate;
const DOMAIN = 'a.bitrix24.ru';

const cacheOf = (): never => {
    const store = new Map<string, unknown>();
    return {
        get: jest.fn((_domain: string, key: string) =>
            Promise.resolve(store.get(key) ?? null),
        ),
        set: jest.fn((_domain: string, key: string, data: unknown) => {
            store.set(key, data);
            return Promise.resolve();
        }),
    } as never;
};

describe('отметка «Пересчитать» для защиты фона', () => {
    it('отметки нет — пересчёта после начала прохода нет', async () => {
        expect(await isDigestRecountAfter(cacheOf(), DOMAIN, DATE, 1000)).toBe(
            false,
        );
    });

    it('пересчёт начался после начала прохода — да; до начала — нет', async () => {
        const cache = cacheOf();
        await markDigestRecount(cache, DOMAIN, DATE, 5000);
        expect(await isDigestRecountAfter(cache, DOMAIN, DATE, 4000)).toBe(
            true,
        );
        expect(await isDigestRecountAfter(cache, DOMAIN, DATE, 5000)).toBe(
            false,
        );
        expect(await isDigestRecountAfter(cache, DOMAIN, DATE, 6000)).toBe(
            false,
        );
    });

    it('отметка другого дня не мешает', async () => {
        const cache = cacheOf();
        await markDigestRecount(cache, DOMAIN, '2026-12-21' as IsoDate, 5000);
        expect(await isDigestRecountAfter(cache, DOMAIN, DATE, 1000)).toBe(
            false,
        );
    });

    it('сбой кэша: чтение — «нет» (как раньше), запись не бросает', async () => {
        const broken = {
            get: jest.fn(() => Promise.reject(new Error('redis'))),
            set: jest.fn(() => Promise.reject(new Error('redis'))),
        } as never;
        await expect(
            markDigestRecount(broken, DOMAIN, DATE, 1),
        ).resolves.toBeUndefined();
        expect(await isDigestRecountAfter(broken, DOMAIN, DATE, 0)).toBe(false);
    });
});
