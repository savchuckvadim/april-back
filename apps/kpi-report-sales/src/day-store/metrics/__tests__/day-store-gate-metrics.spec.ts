import { Logger } from '@nestjs/common';
import {
    enumerateIsoDays,
    KPI_DAY_SYNC_SOURCE,
    KPI_DAY_SYNC_STATUS,
    shiftIsoDay,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import {
    breakMetric,
    metricRows,
    resetMetrics,
} from '../../../shared/metrics/__tests__/metric-rows.fixture';
import { DAY_STORE_LOCK_KIND } from '../../constants/day-store.const';
import type { DayStoreLockHolder } from '../../lib/day-store-lock-value.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../../lib/day-store-sync.types';
import type { DayStoreEventsQuery } from '../../report-source/day-store-report-query.type';
import type { DayStoreGateResult } from '../../report-source/day-store-readiness.gate';
import { DayStoreReadinessGate } from '../../report-source/day-store-readiness.gate';
import { DayStoreReportSource } from '../../report-source/day-store-report.source';
import { DayStoreTopUpRegistry } from '../../services/day-store-top-up-registry.service';
import { DAY_STORE_METRIC } from '../day-store-metrics.const';

/**
 * Метрики ворот на настоящих воротах: каждая ветка решения — своя причина,
 * ожидание — до решения, а не до конца чтения строк.
 */
const DOMAIN = 'april-garant.bitrix24.ru';
/** 14.12.2026 15:00 по Москве. */
const NOW = new Date('2026-12-14T12:00:00Z');
const TODAY = '2026-12-14';
const PERIOD = { from: '2026-12-01', to: '2026-12-10' };

/** Полная загрузка после конца дня (06:00 МСК следующего дня). */
const readyDay = (day: string): KpiDaySyncState => ({
    day,
    source: KPI_DAY_SYNC_SOURCE.events,
    status: KPI_DAY_SYNC_STATUS.ok,
    rowsCount: 1,
    syncedAt: new Date(`${shiftIsoDay(day, 1)}T03:00:00Z`),
    attemptedAt: null,
    closedAt: null,
    error: null,
    checkResult: null,
    emptyReadMark: null,
});

const PERIOD_READY = enumerateIsoDays(PERIOD.from, PERIOD.to).map(readyDay);

/** Попытка дочитки за сегодня: удачная (`topup`) или неудачная. */
const attempt = (
    source: KpiDaySyncState['source'],
    minutesAgo: number,
): KpiDaySyncState => {
    const at = new Date(NOW.getTime() - minutesAgo * 60_000);
    return { ...readyDay(TODAY), source, syncedAt: at, attemptedAt: at };
};

const topUpIn =
    (ms: number, outcome: DayStoreDayResult['outcome'], message?: string) =>
    (): Promise<DayStoreDayResult> =>
        new Promise(resolve =>
            setTimeout(
                () => resolve({ day: TODAY, outcome, rows: 0, message }),
                ms,
            ),
        );

const { ok, error, busy } = DAY_STORE_SYNC_OUTCOME;

interface GateCase {
    days?: KpiDaySyncState[];
    attempts?: KpiDaySyncState[];
    topUp?: () => Promise<DayStoreDayResult>;
    /** Кто держит замок записи портала. */
    holder?: DayStoreLockHolder['kind'];
    rereading?: boolean;
    factsFail?: boolean;
    gate?: { prepare: () => Promise<DayStoreGateResult> };
}

const setup = (given: GateCase = {}) => {
    const days = given.days ?? PERIOD_READY;
    const syncs = {
        listRange: (_portal: bigint, from: string, to: string) =>
            Promise.resolve(
                days.filter(state => state.day >= from && state.day <= to),
            ),
        findDay: (_portal: bigint, _day: string, source: string) =>
            Promise.resolve(
                given.attempts?.find(state => state.source === source) ?? null,
            ),
    };
    const topUp = jest.fn(given.topUp ?? topUpIn(7_000, ok));
    const holder = given.holder ? { kind: given.holder, startedAt: NOW } : null;
    const gate = new DayStoreReadinessGate(
        { requirePortalId: () => Promise.resolve(1n) } as never,
        syncs as never,
        new DayStoreTopUpRegistry({ topUp } as never, { topUp } as never),
        { holder: () => Promise.resolve(holder) } as never,
    );
    const facts = {
        // Чтение строк из базы долгое: в ожидание ворот оно не входит.
        findByEventDays: () =>
            new Promise((resolve, reject) =>
                setTimeout(
                    () =>
                        given.factsFail
                            ? reject(new Error('база недоступна'))
                            : resolve([]),
                    500,
                ),
            ),
        findByPlanDays: () => Promise.resolve([]),
    };
    return new DayStoreReportSource(
        { mode: () => Promise.resolve('on') } as never,
        (given.gate ?? gate) as never,
        facts as never,
        { sumByUsers: () => Promise.resolve(new Map()) } as never,
        {
            request: () => Promise.resolve(),
            inProgress: () => Promise.resolve(given.rereading === true),
        } as never,
    );
};

const query = (
    overrides: Partial<DayStoreEventsQuery> = {},
): DayStoreEventsQuery => ({
    domain: DOMAIN,
    ...PERIOD,
    userIds: ['7'],
    now: NOW,
    topUpWait: 'long',
    dueActionCodes: null,
    ...overrides,
});

/** Дождаться работы на фальшивых таймерах. */
const finished = async <T>(work: Promise<T>): Promise<T> => {
    await jest.advanceTimersByTimeAsync(200_000);
    return work;
};

const gateRows = () => metricRows(DAY_STORE_METRIC.gateTotal);
const waitedSeconds = () => metricRows(DAY_STORE_METRIC.gateSeconds, 'sum');

describe('метрики ворот хранилища', () => {
    beforeEach(() => {
        resetMetrics();
        jest.useFakeTimers({ now: NOW });
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    const failedDay = {
        ...readyDay('2026-12-05'),
        status: KPI_DAY_SYNC_STATUS.error,
    };
    const without = (day: string) =>
        PERIOD_READY.filter(state => state.day !== day);

    it.each<[string, string, number, GateCase]>([
        [
            'ready',
            'свежая дочитка уже была',
            0,
            { attempts: [attempt(KPI_DAY_SYNC_SOURCE.topup, 2)] },
        ],
        ['topped_up', 'дождались дочитки', 7, {}],
    ])('из хранилища, %s: %s', async (reason, _, seconds, given) => {
        const facts = await finished(setup(given).eventFacts(query()));
        expect(facts).toEqual({ events: [], planned: [] });
        expect(await gateRows()).toEqual([
            {
                domain: DOMAIN,
                kind: 'events',
                decision: 'store',
                reason,
                value: 1,
            },
        ]);
        expect(await waitedSeconds()).toEqual([
            { kind: 'events', decision: 'store', value: seconds },
        ]);
    });

    it('из хранилища, history_not_ready: «К исполнению» — из Битрикса', async () => {
        const facts = await finished(
            setup().eventFacts(query({ dueActionCodes: ['plan'] })),
        );
        expect(facts).toEqual({ events: [], planned: null });
        expect(await gateRows()).toEqual([
            expect.objectContaining({
                decision: 'store',
                reason: 'history_not_ready',
            }),
        ]);
    });

    it.each<[string, string, number, GateCase]>([
        ['days_missing', 'дня периода нет', 0, { days: without('2026-12-05') }],
        [
            'days_error',
            'загрузка дня упала',
            0,
            { days: [...without('2026-12-05'), failedDay] },
        ],
        [
            'wait_expired',
            'дочитка дольше срока',
            180,
            { topUp: topUpIn(190_000, ok) },
        ],
        ['top_up_failed', 'дочитка упала', 4, { topUp: topUpIn(4_000, error) }],
        [
            'top_up_failed',
            'недавняя попытка неудачна',
            0,
            { attempts: [attempt(KPI_DAY_SYNC_SOURCE.topupError, 2)] },
        ],
        [
            'busy',
            'замок держит загрузка истории',
            1,
            {
                topUp: topUpIn(1_000, busy),
                holder: DAY_STORE_LOCK_KIND.backfill,
            },
        ],
        ['rereading', 'отметка «Пересчитать»', 0, { rereading: true }],
        [
            'rereading',
            'замок держит перечитка',
            0,
            {
                attempts: [attempt(KPI_DAY_SYNC_SOURCE.topup, 2)],
                holder: DAY_STORE_LOCK_KIND.report,
            },
        ],
        [
            'store_error',
            'строки не прочитались, хотя ворота открылись',
            7,
            { factsFail: true },
        ],
    ])('из Битрикса, %s: %s', async (reason, _, seconds, given) => {
        expect(await finished(setup(given).eventFacts(query()))).toBeNull();
        expect(await gateRows()).toEqual([
            {
                domain: DOMAIN,
                kind: 'events',
                decision: 'bitrix',
                reason,
                value: 1,
            },
        ]);
        expect(await waitedSeconds()).toEqual([
            { kind: 'events', decision: 'bitrix', value: seconds },
        ]);
    });

    describe('отчёт по частям: решение одно — после дочитки', () => {
        const early = () => query({ onProvisional: () => Promise.resolve() });

        it('предварительные цифры ушли, дочитка удалась — topped_up', async () => {
            const cursor = attempt(KPI_DAY_SYNC_SOURCE.topup, 31);
            const source = setup({
                attempts: [cursor],
                topUp: topUpIn(40_000, ok),
            });
            expect(await finished(source.eventFacts(early()))).not.toBeNull();
            expect(await gateRows()).toEqual([
                expect.objectContaining({ reason: 'topped_up', value: 1 }),
            ]);
            expect(await waitedSeconds()).toEqual([
                expect.objectContaining({ decision: 'store', value: 40 }),
            ]);
        });

        it('ожидание сорвалось сбоем — store_error, а не ready', async () => {
            const provisional = {
                asOf: NOW,
                settled: Promise.resolve({
                    ready: false as const,
                    reason: 'дочитка не дождалась: Redis недоступен',
                }),
            };
            const source = setup({
                gate: {
                    prepare: () =>
                        Promise.resolve({
                            ready: true,
                            portalId: 1n,
                            provisional,
                        }),
                },
            });
            expect(await finished(source.eventFacts(early()))).toBeNull();
            expect(await gateRows()).toEqual([
                expect.objectContaining({
                    decision: 'bitrix',
                    reason: 'store_error',
                }),
            ]);
        });
    });

    it('«Пересчитать»: force без ожидания — в воротах отчёт не стоял', async () => {
        await setup().requestReread({ domain: DOMAIN, ...PERIOD }, 'events');
        expect(await gateRows()).toEqual([
            expect.objectContaining({ decision: 'bitrix', reason: 'force' }),
        ]);
        expect(await waitedSeconds()).toEqual([]);
    });

    it('звонки: закрытый период без дочитки — ready, вид calls; эфир видит перечитку', async () => {
        await finished(setup().callCounts(query()));
        await setup({ rereading: true }).rereading(
            { domain: DOMAIN, ...PERIOD },
            'calls',
        );
        expect(await gateRows()).toEqual([
            expect.objectContaining({ kind: 'calls', reason: 'ready' }),
            expect.objectContaining({ kind: 'calls', reason: 'rereading' }),
        ]);
    });

    it('метрики сломаны — отчёт из хранилища, как обычно', async () => {
        breakMetric(DAY_STORE_METRIC.gateTotal);
        breakMetric(DAY_STORE_METRIC.topUpSeconds);
        expect(await finished(setup().eventFacts(query()))).toEqual({
            events: [],
            planned: [],
        });
    });
});
