import type { KpiEventFactInput } from '@lib/kpi-day-store';
import type { PagedResult } from '../../digest/lib/digest-page-loader';
import { resolveDayStoreListFields } from '../lib/day-store-list-fields.util';
import { DayStoreDayReader } from '../use-cases/day-store-day.reader';
import { dayStorePortalModel, listRow } from './day-store.fixture';

const mockLoad = jest.fn<
    Promise<PagedResult>,
    [unknown, { filter: Record<string, unknown> }]
>();
jest.mock('../../digest/lib/digest-page-loader', () => ({
    ...jest.requireActual<object>('../../digest/lib/digest-page-loader'),
    loadListElements: (
        api: unknown,
        query: { filter: Record<string, unknown> },
    ): Promise<PagedResult> => mockLoad(api, query),
}));

const row = (id: number, date = '14.12.2026 10:00:00') =>
    listRow({ id, type: 'call', action: 'done', user: 7, date });

const page = (ids: number[], truncated: boolean): PagedResult => ({
    rows: ids.map(id => row(id)),
    total: truncated ? 99_999 : ids.length,
    truncated,
});

const reader = new DayStoreDayReader(
    {} as never,
    resolveDayStoreListFields(dayStorePortalModel()),
);

const QUERY = {
    afterId: 100,
    modifiedSinceLocal: '14.12.2026 03:00:00',
    modifiedStartAfter: 0,
};

describe('DayStoreDayReader.readUpdates (дочитка порциями)', () => {
    beforeEach(() => mockLoad.mockReset());

    it('берёт только новые id и правки по времени изменения; запись задним числом — в свой день', async () => {
        mockLoad
            .mockResolvedValueOnce({
                rows: [row(101), row(102, '10.12.2026 18:00:00')],
                total: 2,
                truncated: false,
            })
            .mockResolvedValueOnce(page([50], false));
        const written: KpiEventFactInput[][] = [];
        const result = await reader.readUpdates(QUERY, async facts => {
            written.push(facts);
            await Promise.resolve();
        });

        expect(mockLoad.mock.calls.map(call => call[1].filter)).toEqual([
            { '>ID': 100 },
            {
                '>=TIMESTAMP_X': '14.12.2026 03:00:00',
                '<=ID': 100,
                '>ID': 0,
            },
        ]);
        expect(
            written.flat().map(fact => [fact.elementId, fact.eventDay]),
        ).toEqual([
            [101, '2026-12-14'],
            [102, '2026-12-10'],
            [50, '2026-12-14'],
        ]);
        expect(result).toEqual(
            expect.objectContaining({ total: 3, portions: 2, complete: true }),
        );
    });

    it('время запросов — по частям («после id» и «правки с»), запись порций в него не входит', async () => {
        jest.useFakeTimers({ now: new Date('2026-12-16T06:44:33Z') });
        const slow =
            (ms: number, result: PagedResult) => (): Promise<PagedResult> =>
                new Promise(resolve => setTimeout(() => resolve(result), ms));
        mockLoad
            .mockImplementationOnce(slow(300, page([101], false)))
            .mockImplementationOnce(slow(4_000, page([50], false)));
        const pending = reader.readUpdates(QUERY, async () => {
            await new Promise(resolve => setTimeout(resolve, 1_000));
        });
        await jest.advanceTimersByTimeAsync(10_000);
        const result = await pending;
        jest.useRealTimers();
        expect(result.readMs).toEqual({ added: 300, modified: 4_000 });
    });

    it('записей портала в хранилище нет (afterId null) — только окно правок, без выкачки всей истории', async () => {
        mockLoad.mockResolvedValueOnce(page([7], false));
        const result = await reader.readUpdates(
            { ...QUERY, afterId: null },
            () => Promise.resolve(),
        );
        expect(mockLoad.mock.calls.map(call => call[1].filter)).toEqual([
            { '>=TIMESTAMP_X': '14.12.2026 03:00:00', '>ID': 0 },
        ]);
        expect(result.complete).toBe(true);
    });

    it('обрезанная порция — следующая с последнего id; каждая порция пишется сразу', async () => {
        mockLoad
            .mockResolvedValueOnce(page([101, 150], true))
            .mockResolvedValueOnce(page([151], false))
            .mockResolvedValueOnce(page([], false));
        const handler = jest.fn<Promise<void>, unknown[]>(() =>
            Promise.resolve(),
        );
        const result = await reader.readUpdates(QUERY, handler);

        expect(mockLoad.mock.calls.map(call => call[1].filter['>ID'])).toEqual([
            100, 150, 0,
        ]);
        expect(handler).toHaveBeenCalledTimes(2);
        // Позиция порции — последний ID порции и её часть.
        expect(handler.mock.calls.map(call => call[1])).toEqual([
            { part: 'added', lastId: 150 },
            { part: 'added', lastId: 151 },
        ]);
        expect(result.complete).toBe(true);
    });

    it('правки в несколько порций: граница `<=ID` одна на весь запуск, а «после id» растёт', async () => {
        mockLoad
            .mockResolvedValueOnce(page([], false))
            .mockResolvedValueOnce(page([10, 20], true))
            .mockResolvedValueOnce(page([30], false));
        await reader.readUpdates(QUERY, () => Promise.resolve());
        expect(
            mockLoad.mock.calls.slice(1).map(call => call[1].filter),
        ).toEqual([
            { '>=TIMESTAMP_X': '14.12.2026 03:00:00', '<=ID': 100, '>ID': 0 },
            { '>=TIMESTAMP_X': '14.12.2026 03:00:00', '<=ID': 100, '>ID': 20 },
        ]);
    });

    it('не больше 5 порций за запуск — остальное в следующий, complete = false', async () => {
        mockLoad.mockImplementation((_api, query) =>
            Promise.resolve(page([Number(query.filter['>ID']) + 1], true)),
        );
        const result = await reader.readUpdates(QUERY, () => Promise.resolve());
        expect(mockLoad).toHaveBeenCalledTimes(5);
        expect(result).toEqual(
            expect.objectContaining({ portions: 5, complete: false }),
        );
    });

    it('правки окна продолжаются с позиции прошлого запуска', async () => {
        mockLoad
            .mockResolvedValueOnce(page([], false))
            .mockResolvedValueOnce(page([801], false));
        const handler = jest.fn<Promise<void>, unknown[]>(() =>
            Promise.resolve(),
        );
        await reader.readUpdates(
            { ...QUERY, modifiedStartAfter: 777 },
            handler,
        );
        // Продолжение окна: позиция 777 из Redis, граница `<=ID` — к началу
        // ЭТОГО запуска (новые записи читает часть «новые»).
        expect(mockLoad.mock.calls[1][1].filter).toEqual({
            '>=TIMESTAMP_X': '14.12.2026 03:00:00',
            '<=ID': 100,
            '>ID': 777,
        });
        expect(handler.mock.calls.map(call => call[1])).toEqual([
            { part: 'modified', lastId: 801 },
        ]);
    });
});
