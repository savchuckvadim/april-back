import { emptyKpiCallCounts } from '@lib/kpi-day-store';
import { storedAirtime } from '../lib/airtime-from-store.util';

const DOMAIN = 'april-garant.bitrix24.ru';
/** 14.12.2026 15:00 по Москве. */
const NOW = new Date('2026-12-14T12:00:00Z');
const USERS = [
    { ID: '7', NAME: 'Анна', LAST_NAME: 'Тестова' },
    { ID: '8', NAME: 'Борис', LAST_NAME: 'Тестов' },
];

const COUNTS = {
    ...emptyKpiCallCounts(),
    callsAll: 9,
    callsAnswered: 6,
    callsIn: 2,
    callsOut: 4,
    secondsIn: 120,
    secondsOut: 300,
    secondsAll: 430,
};

const storeOf = (on = true, rereading = false) => ({
    isOn: jest.fn(() => Promise.resolve(on)),
    callCounts: jest.fn(() => Promise.resolve(new Map([[7, COUNTS]]))),
    requestReread: jest.fn(() => Promise.resolve()),
    rereading: jest.fn(() => Promise.resolve(rereading)),
});

const query = (
    overrides: Partial<Parameters<typeof storedAirtime>[1]> = {},
) => ({
    domain: DOMAIN,
    dateFrom: '2026-12-01',
    dateTo: '2026-12-13',
    departament: USERS,
    now: NOW,
    ...overrides,
});

describe('storedAirtime: эфир из хранилища', () => {
    it('колонки эфира → форма старой ручки; сотрудник без звонков — нули', async () => {
        const result = await storedAirtime(storeOf(), query());
        expect(result?.users).toEqual([
            {
                user: USERS[0],
                userName: 'Анна Тестова',
                callsCount: 6,
                airtimeSeconds: 430,
                incoming: { count: 2, seconds: 120 },
                outgoing: { count: 4, seconds: 300 },
            },
            expect.objectContaining({
                callsCount: 0,
                airtimeSeconds: 0,
            }),
        ]);
        expect(result?.rowsFetched).toBe(0);
    });

    it('в журнале хранилища эфир — отдельной меткой airtime, не calls', async () => {
        const store = storeOf();
        await storedAirtime(store, query());
        expect(store.callCounts).toHaveBeenCalledWith({
            domain: DOMAIN,
            from: '2026-12-01',
            to: '2026-12-13',
            userIds: ['7', '8'],
            now: NOW,
            label: 'airtime',
        });
    });

    it('период задевает сегодня или границы с временем — как раньше (без хранилища)', async () => {
        const store = storeOf();
        expect(
            await storedAirtime(store, query({ dateTo: '2026-12-14' })),
        ).toBeNull();
        expect(
            await storedAirtime(
                store,
                query({ dateFrom: '2026-12-01T00:00:00+03:00' }),
            ),
        ).toBeNull();
        expect(store.callCounts).not.toHaveBeenCalled();
    });

    it('режим не on — как раньше; «Пересчитать» — перечитка телефонии джобой и старый путь', async () => {
        const off = storeOf(false);
        expect(await storedAirtime(off, query())).toBeNull();
        const on = storeOf();
        expect(
            await storedAirtime(on, query({ forceRefresh: true })),
        ).toBeNull();
        expect(on.requestReread).toHaveBeenCalledWith(
            expect.objectContaining({ from: '2026-12-01', to: '2026-12-13' }),
            'calls',
        );
        expect(on.callCounts).not.toHaveBeenCalled();
    });

    it('перечитка по «Пересчитать» за этот период ещё идёт — эфир из Битрикса', async () => {
        const store = storeOf(true, true);
        expect(await storedAirtime(store, query())).toBeNull();
        expect(store.rereading).toHaveBeenCalledWith(
            { domain: DOMAIN, from: '2026-12-01', to: '2026-12-13', now: NOW },
            'calls',
        );
        expect(store.callCounts).not.toHaveBeenCalled();
    });
});
