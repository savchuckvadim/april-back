import { emptyKpiCallCounts } from '@lib/kpi-day-store';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { KPI_RESULT_TTL_SECONDS } from '../constants/report-queue.const';
import type { GetCallingStatisticDto } from '../dto/calling-statistic.dto';
import { callingResultsFromStore } from '../lib/calling-statistic-from-store.util';
import { CallingStatisticUseCase } from '../use-cases/kpi-calling-statistic.use-case';

const METHOD = 'voximplant.statistic.get';
const BUCKETS = ['all', 30, 60, 180, 300, 600] as const;

const TOTALS: Record<string, number> = Object.fromEntries(
    ['1', '2'].flatMap(user =>
        BUCKETS.map(bucket => [`${METHOD}_${bucket}_${user}`, 50]),
    ),
);

const chunk = (): IBitrixBatchResponseResult =>
    ({
        result: Object.fromEntries(Object.keys(TOTALS).map(key => [key, []])),
        result_total: TOTALS,
        result_error: [],
        result_next: [],
    }) as unknown as IBitrixBatchResponseResult;

const COUNTS = {
    ...emptyKpiCallCounts(),
    callsAll: 12,
    calls30: 7,
    calls60: 5,
    calls180: 3,
    calls300: 2,
    calls600: 1,
};

const dto = (): GetCallingStatisticDto =>
    ({
        domain: 'example.bitrix24.ru',
        filters: {
            departament: [
                { ID: '1', NAME: 'Иван', LAST_NAME: 'Иванов' },
                { ID: '2', NAME: 'Пётр', LAST_NAME: 'Петров' },
                { ID: '', NAME: 'Без id', LAST_NAME: '' },
            ],
            dateFrom: '2026-06-01',
            dateTo: '2026-06-30',
        },
    }) as GetCallingStatisticDto;

const setup = (on: boolean, counts: Map<number, typeof COUNTS> | null) => {
    const api = {
        addCmdBatch: jest.fn(),
        callBatchWithConcurrency: jest.fn(() => Promise.resolve([chunk()])),
    };
    const cache = { setReady: jest.fn(() => Promise.resolve(undefined)) };
    const store = {
        isOn: jest.fn(() => Promise.resolve(on)),
        callCounts: jest.fn(() => Promise.resolve(counts)),
        requestReread: jest.fn(() => Promise.resolve()),
    };
    return { api, cache, store };
};

describe('CallingStatisticUseCase: режим хранилища показателей по дням', () => {
    it('срок ожидания дочитки из задачи очереди доходит до запроса к хранилищу; без него — не задан (коротко)', async () => {
        const { api, cache, store } = setup(true, new Map([[1, COUNTS]]));
        const useCase = new CallingStatisticUseCase(
            api as never,
            cache as never,
            store,
        );
        await useCase.get(dto(), { topUpWait: 'long' });
        await useCase.get(dto());
        const [withWait, without] = store.callCounts.mock.calls as unknown as [
            [{ topUpWait?: string }],
            [{ topUpWait?: string }],
        ];
        expect(withWait[0].topUpWait).toBe('long');
        expect(without[0].topUpWait).toBeUndefined();
    });

    it('computedFromStore: откуда счётчики последнего расчёта (метрики)', async () => {
        const fromStoreWith = async (
            counts: Map<number, typeof COUNTS> | null,
        ) => {
            const { api, cache, store } = setup(true, counts);
            const useCase = new CallingStatisticUseCase(
                api as never,
                cache as never,
                store,
            );
            expect(useCase.computedFromStore()).toBe(false);
            await useCase.get(dto());
            return useCase.computedFromStore();
        };
        expect(await fromStoreWith(new Map([[1, COUNTS]]))).toBe(true);
        expect(await fromStoreWith(null)).toBe(false);
    });

    it('on и дни готовы — бакеты из часов хранилища той же формы, батча нет; ключ ds, TTL буфера', async () => {
        const { api, cache, store } = setup(true, new Map([[1, COUNTS]]));
        const result = await new CallingStatisticUseCase(
            api as never,
            cache as never,
            store,
        ).get(dto());

        expect(api.addCmdBatch).not.toHaveBeenCalled();
        expect(store.callCounts).toHaveBeenCalledWith(
            expect.objectContaining({
                from: '2026-06-01',
                to: '2026-06-30',
                userIds: ['1', '2', ''],
            }),
        );
        expect(result[0].callings.map(item => [item.id, item.count])).toEqual([
            ['all', 12],
            [30, 7],
            [60, 5],
            [180, 3],
            [300, 2],
            [600, 1],
        ]);
        // Сотрудник без звонков — нули, без id — пусто (как у старого пути).
        expect(result[1].callings.every(item => item.count === 0)).toBe(true);
        expect(result[2].callings).toEqual([]);
        const calls = cache.setReady.mock.calls as unknown as unknown[][];
        expect(calls[0][2]).toBe('v1:result:2026-06-01_2026-06-30:1_2:ds');
        expect(calls[0][4]).toBe(KPI_RESULT_TTL_SECONDS);
    });

    it('on, но хранилищу нельзя верить — батч в Битрикс, как раньше', async () => {
        const { api, store } = setup(true, null);
        const result = await new CallingStatisticUseCase(
            api as never,
            undefined,
            store,
        ).get(dto());
        expect(api.callBatchWithConcurrency).toHaveBeenCalled();
        expect(result[0].callings[0].count).toBe(50);
    });

    it('форма результата из хранилища совпадает с формой старого пути (действия бакетов)', () => {
        const [row] = callingResultsFromStore(
            [{ ID: '1', NAME: 'Иван', LAST_NAME: 'Иванов' }],
            new Map([[1, COUNTS]]),
        );
        expect(row.userName).toBe('Иван');
        expect(row.callings[0]).toEqual({
            id: 'all',
            action: 'Наборов номера',
            count: 12,
            duration: 0,
        });
    });

    it('«Пересчитать» при on — перечитка телефонии джобой, этот раз батчем из Битрикса', async () => {
        const { api, store } = setup(true, new Map([[1, COUNTS]]));
        const result = await new CallingStatisticUseCase(
            api as never,
            undefined,
            store,
        ).get(dto(), { forceRefresh: true });
        expect(store.requestReread).toHaveBeenCalledWith(
            expect.objectContaining({ from: '2026-06-01', to: '2026-06-30' }),
            'calls',
        );
        expect(store.callCounts).not.toHaveBeenCalled();
        expect(result[0].callings[0].count).toBe(50);
    });

    it('режим из задачи воркера: dayStore false — хранилище не спрашивается', async () => {
        const { api, store } = setup(true, new Map([[1, COUNTS]]));
        await new CallingStatisticUseCase(api as never, undefined, store).get(
            dto(),
            { dayStore: false },
        );
        expect(store.isOn).not.toHaveBeenCalled();
        expect(store.callCounts).not.toHaveBeenCalled();
    });
});
