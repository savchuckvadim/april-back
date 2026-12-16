import {
    DayStoreTopUpProgressStore,
    type DayStoreTopUpProgress,
} from '../services/day-store-top-up-progress.store';

const DOMAIN = 'april-garant.bitrix24.ru';
const KEY = `kpi-day-store:topup-progress:${DOMAIN}`;
const CURSOR = new Date('2026-12-14T11:30:00.000Z');

const SAVED: DayStoreTopUpProgress = {
    cursor: CURSOR.toISOString(),
    windowFrom: '2026-12-14T05:30:00.000Z',
    windowStartedAt: '2026-12-14T12:00:00.000Z',
    lastId: 777,
};

const setup = (raw: string | null = JSON.stringify(SAVED)) => {
    const client = {
        get: jest.fn(() => Promise.resolve(raw)),
        set: jest.fn(() => Promise.resolve('OK')),
        del: jest.fn(() => Promise.resolve(1)),
    };
    const store = new DayStoreTopUpProgressStore({
        getClient: () => client,
    } as never);
    return { store, client };
};

describe('DayStoreTopUpProgressStore', () => {
    it('позиция того же курсора — продолжение окна', async () => {
        const { store, client } = setup();
        expect(await store.resume(DOMAIN, CURSOR)).toEqual(SAVED);
        expect(client.get).toHaveBeenCalledWith(KEY);
        expect(client.del).not.toHaveBeenCalled();
    });

    it('позиция начата от другого курсора — снимается, окно сначала', async () => {
        const { store, client } = setup();
        const other = new Date('2026-12-14T12:30:00.000Z');
        expect(await store.resume(DOMAIN, other)).toBeNull();
        expect(client.del).toHaveBeenCalledWith(KEY);
    });

    it('старая форма без курсора и начала окна или битый JSON — окна нет', async () => {
        const old = JSON.stringify({ windowFrom: SAVED.windowFrom, lastId: 5 });
        expect(await setup(old).store.get(DOMAIN)).toBeNull();
        expect(await setup('{').store.get(DOMAIN)).toBeNull();
    });

    it('пояс запаса окна в позиции: известный — читается; чужое значение — окна нет', async () => {
        const withZone = { ...SAVED, zone: 'unset' };
        expect(await setup(JSON.stringify(withZone)).store.get(DOMAIN)).toEqual(
            withZone,
        );
        const broken = JSON.stringify({ ...SAVED, zone: 'portal' });
        expect(await setup(broken).store.get(DOMAIN)).toBeNull();
    });

    it('позиция пишется с TTL 7 дней', async () => {
        const { store, client } = setup();
        await store.set(DOMAIN, SAVED);
        expect(client.set).toHaveBeenCalledWith(
            KEY,
            JSON.stringify(SAVED),
            'EX',
            7 * 24 * 60 * 60,
        );
    });

    it('снятие: true; Redis не ответил — false (курсор тогда не двигают)', async () => {
        const { store, client } = setup();
        expect(await store.clear(DOMAIN)).toBe(true);
        client.del.mockRejectedValueOnce(new Error('нет связи'));
        expect(await store.clear(DOMAIN)).toBe(false);
    });
});
