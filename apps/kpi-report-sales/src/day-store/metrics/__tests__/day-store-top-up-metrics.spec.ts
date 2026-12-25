import {
    metricRows,
    resetMetrics,
} from '../../../shared/metrics/__tests__/metric-rows.fixture';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreSyncOutcome,
} from '../../lib/day-store-sync.types';
import { DayStoreTopUpRegistry } from '../../services/day-store-top-up-registry.service';
import {
    DAY_STORE_METRIC,
    DAY_STORE_TOP_UP_TRIGGER,
} from '../day-store-metrics.const';
import { timedTopUp } from '../day-store-metrics';

const DOMAIN = 'april-garant.bitrix24.ru';
const { schedule, entry, report, nightly } = DAY_STORE_TOP_UP_TRIGGER;

const resultOf = (outcome: DayStoreSyncOutcome) => ({
    day: '2026-12-14',
    outcome,
    rows: 0,
});

const after = (seconds: number, outcome: DayStoreSyncOutcome) =>
    jest.fn(
        () =>
            new Promise<ReturnType<typeof resultOf>>(resolve =>
                setTimeout(() => resolve(resultOf(outcome)), seconds * 1000),
            ),
    );

const seconds = () => metricRows(DAY_STORE_METRIC.topUpSeconds, 'sum');
const counts = () => metricRows(DAY_STORE_METRIC.topUpSeconds, 'count');

describe('метрика дочитки записей', () => {
    beforeEach(() => {
        resetMetrics();
        jest.useFakeTimers();
    });
    afterEach(() => jest.useRealTimers());

    const { ok, fullLoad, partial, error, locked, deferred, unavailable } =
        DAY_STORE_SYNC_OUTCOME;

    it.each<[DayStoreSyncOutcome, string]>([
        [ok, 'ok'],
        [fullLoad, 'ok'],
        [partial, 'partial'],
        [error, 'error'],
        [locked, 'error'],
        [deferred, 'error'],
        [unavailable, 'error'],
    ])('исход %s — %s, время — целиком', async (from, outcome) => {
        const pending = timedTopUp(DOMAIN, nightly, after(42, from));
        await jest.advanceTimersByTimeAsync(42_000);
        expect(await pending).toEqual(resultOf(from));
        expect(await seconds()).toEqual([
            { domain: DOMAIN, trigger: 'nightly', outcome, value: 42 },
        ]);
    });

    it.each([DAY_STORE_SYNC_OUTCOME.throttled, DAY_STORE_SYNC_OUTCOME.busy])(
        'исход %s — Битрикс не читали, не считаем',
        async outcome => {
            await timedTopUp(DOMAIN, entry, () =>
                Promise.resolve(resultOf(outcome)),
            );
            expect(await counts()).toEqual([]);
        },
    );

    it('упала исключением — error, и исключение летит дальше', async () => {
        await expect(
            timedTopUp(DOMAIN, entry, () => Promise.reject(new Error('нет'))),
        ).rejects.toThrow('нет');
        expect(await counts()).toEqual([
            { domain: DOMAIN, trigger: 'entry', outcome: 'error', value: 1 },
        ]);
    });

    describe('через общий реестр', () => {
        const setup = () => {
            const events = after(5, ok);
            const calls = after(5, ok);
            const registry = new DayStoreTopUpRegistry(
                { topUp: events } as never,
                { topUp: calls } as never,
            );
            return { registry, events, calls };
        };

        it('считается запустивший: отчёт присоединился к дочитке по расписанию', async () => {
            const { registry, events } = setup();
            const flights = registry.of('events');
            const pending = Promise.all([
                flights.start(DOMAIN, schedule),
                flights.within(DOMAIN, 20_000),
            ]);
            await jest.advanceTimersByTimeAsync(5_000);
            await pending;
            expect(events).toHaveBeenCalledTimes(1);
            expect(await counts()).toEqual([
                { domain: DOMAIN, trigger: schedule, outcome: 'ok', value: 1 },
            ]);
        });

        it('ворота запустили сами — report; дочитка звонков не считается', async () => {
            const { registry } = setup();
            const pending = Promise.all([
                registry.of('events').within(DOMAIN, 20_000),
                registry.of('calls').within(DOMAIN, 20_000),
            ]);
            await jest.advanceTimersByTimeAsync(5_000);
            await pending;
            expect(await counts()).toEqual([
                { domain: DOMAIN, trigger: report, outcome: 'ok', value: 1 },
            ]);
        });
    });

    it('порталов больше потолка — остальные в other', async () => {
        for (let index = 0; index < 35; index++) {
            await timedTopUp(`portal-${index}.bitrix24.ru`, entry, () =>
                Promise.resolve(resultOf(ok)),
            );
        }
        const rows = await counts();
        expect(rows.length).toBeLessThanOrEqual(31);
        expect(rows).toContainEqual(
            expect.objectContaining({ domain: 'other' }),
        );
    });
});
