import {
    enumerateIsoDays,
    shiftIsoDay,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import { DAY_STORE_LOCK_KIND } from '../../constants/day-store.const';
import type { DayStoreLockHolder } from '../../lib/day-store-lock-value.util';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../../lib/day-store-sync.types';
import { DayStoreTopUpRegistry } from '../../services/day-store-top-up-registry.service';
import { provisionalAsOf } from '../day-store-gate-early';
import {
    DayStoreReadinessGate,
    type DayStoreGateInput,
    type DayStoreGateProvisional,
    type DayStoreGateResult,
} from '../day-store-readiness.gate';

/**
 * Ранний ответ ворот — отчёт по частям (1б плана первой загрузки): идущая
 * дочитка дольше ~3 с — числа последней удачной дочитки (`asOf` — её
 * курсор), итог — решением после дочитки; границы — ждём, как раньше.
 */
const DOMAIN = 'april-garant.bitrix24.ru';
/** 14.12.2026 15:00 по Москве; местный день начался в 13.12 21:00 UTC. */
const NOW = new Date('2026-12-14T12:00:00Z');
const TODAY = '2026-12-14';
const minutesAgo = (minutes: number): Date =>
    new Date(NOW.getTime() - minutes * 60_000);

const readyState = (day: string): KpiDaySyncState => ({
    day,
    source: 'events',
    status: 'ok',
    rowsCount: 1,
    syncedAt: new Date(`${shiftIsoDay(day, 1)}T03:00:00Z`),
    attemptedAt: null,
    closedAt: null,
    error: null,
    checkResult: null,
    emptyReadMark: null,
});

/** Строка курсора дочитки за сегодня: данные полны до `syncedAt`. */
const cursorRow = (
    syncedAt: Date,
    attemptedAt = syncedAt,
): KpiDaySyncState => ({
    ...readyState(TODAY),
    source: 'topup',
    syncedAt,
    attemptedAt,
});

const result = (
    outcome: DayStoreDayResult['outcome'],
    message?: string,
): DayStoreDayResult => ({
    day: TODAY,
    outcome,
    rows: 0,
    ...(message ? { message } : {}),
});

/** Результат дочитки через `ms` миллисекунд. */
const after =
    (ms: number, value: DayStoreDayResult) => (): Promise<DayStoreDayResult> =>
        new Promise(resolve => setTimeout(() => resolve(value), ms));

const setup = (
    options: {
        /** Курсор удачной дочитки за сегодня; null — сегодня её не было. */
        cursor?: KpiDaySyncState | null;
        /** Дни периода, которых нет (не готовы). */
        missingDays?: string[];
    } = {},
) => {
    const missing = new Set(options.missingDays ?? []);
    const states = enumerateIsoDays('2026-12-01', '2026-12-13')
        .filter(day => !missing.has(day))
        .map(readyState);
    const cursor =
        options.cursor === undefined
            ? cursorRow(minutesAgo(31))
            : options.cursor;
    const syncs = {
        listRange: jest.fn(() => Promise.resolve(states)),
        findDay: jest.fn((_portalId: bigint, _day: string, source: string) =>
            Promise.resolve(source === 'topup' ? cursor : null),
        ),
    };
    const eventsTopUp = {
        topUp: jest.fn(after(40_000, result(DAY_STORE_SYNC_OUTCOME.ok))),
    };
    const holder: { value: DayStoreLockHolder | null } = { value: null };
    const locks = { holder: jest.fn(() => Promise.resolve(holder.value)) };
    const gate = new DayStoreReadinessGate(
        { requirePortalId: () => Promise.resolve(1n) } as never,
        syncs as never,
        new DayStoreTopUpRegistry(
            eventsTopUp as never,
            { topUp: jest.fn() } as never,
        ),
        locks as never,
    );
    return { gate, eventsTopUp, holder, syncs };
};

const input = (
    overrides: Partial<DayStoreGateInput> = {},
): DayStoreGateInput => ({
    domain: DOMAIN,
    kind: 'events',
    from: '2026-12-01',
    to: TODAY,
    historyDays: 0,
    now: NOW,
    wait: 'long',
    early: true,
    ...overrides,
});

/** Ответ ворот решился за `ms` (фальшивые таймеры). */
const settledWithin = async (
    pending: Promise<unknown>,
    ms: number,
): Promise<boolean> => {
    let settled = false;
    void pending.then(() => (settled = true));
    await jest.advanceTimersByTimeAsync(ms);
    return settled;
};

const provisionalOf = (answer: DayStoreGateResult): DayStoreGateProvisional => {
    if (!answer.ready || !answer.provisional) {
        throw new Error(`раннего ответа нет: ${JSON.stringify(answer)}`);
    }
    return answer.provisional;
};

describe('DayStoreReadinessGate: ранний ответ отчёту по частям (1б)', () => {
    beforeEach(() => jest.useFakeTimers({ now: NOW }));
    afterEach(() => jest.useRealTimers());

    it('дочитка дольше 3 с — через 3 с числа на курсор последней удачной; итог — после дочитки', async () => {
        const syncedAt = minutesAgo(31);
        const { gate } = setup({
            cursor: cursorRow(syncedAt, minutesAgo(30)),
        });
        const pending = gate.prepare(input());

        expect(await settledWithin(pending, 2_999)).toBe(false);
        await jest.advanceTimersByTimeAsync(1);
        const provisional = provisionalOf(await pending);
        // Момент данных — курсор (syncedAt), а не время попытки.
        expect(provisional.asOf).toEqual(syncedAt);

        expect(await settledWithin(provisional.settled, 36_000)).toBe(false);
        await jest.advanceTimersByTimeAsync(1_000);
        expect(await provisional.settled).toEqual({
            ready: true,
            portalId: 1n,
        });
    });

    it('истории до периода нет — она названа и в раннем ответе', async () => {
        const { gate } = setup();
        const pending = gate.prepare(input({ historyDays: 2 }));
        await jest.advanceTimersByTimeAsync(3_000);
        const answer = await pending;
        expect(provisionalOf(answer).asOf).toEqual(minutesAgo(31));
        expect(answer).toMatchObject({
            unreadyHistory: ['2026-11-29', '2026-11-30'],
        });
    });

    it('дочитка успела за 3 с — сразу итог, без раннего ответа', async () => {
        const { gate, eventsTopUp } = setup();
        eventsTopUp.topUp.mockImplementation(
            after(2_000, result(DAY_STORE_SYNC_OUTCOME.ok)),
        );
        const pending = gate.prepare(input());
        await jest.advanceTimersByTimeAsync(2_000);
        expect(await pending).toEqual({ ready: true, portalId: 1n });
    });

    it('дочитка не удалась после раннего ответа — итог «не верим» с причиной (отчёт из Битрикса)', async () => {
        const { gate, eventsTopUp } = setup();
        eventsTopUp.topUp.mockImplementation(
            after(
                20_000,
                result(DAY_STORE_SYNC_OUTCOME.error, 'QUERY_LIMIT_EXCEEDED'),
            ),
        );
        const pending = gate.prepare(input());
        await jest.advanceTimersByTimeAsync(3_000);
        const provisional = provisionalOf(await pending);
        await jest.advanceTimersByTimeAsync(17_000);
        expect(await provisional.settled).toEqual({
            ready: false,
            reason: `дочитка не удалась: ${TODAY} error (QUERY_LIMIT_EXCEEDED)`,
        });
    });

    it('дочитка не успела за 180 с после раннего ответа — итог «не верим», как без него', async () => {
        const { gate, eventsTopUp } = setup();
        eventsTopUp.topUp.mockImplementation(
            () => new Promise(() => undefined),
        );
        const pending = gate.prepare(input());
        await jest.advanceTimersByTimeAsync(3_000);
        const provisional = provisionalOf(await pending);
        await jest.advanceTimersByTimeAsync(177_000);
        expect(await provisional.settled).toEqual({
            ready: false,
            reason: 'дочитка идёт дольше 180 с — досчитает в фоне',
        });
    });

    describe('границы — раннего ответа нет, ждём дочитку, как раньше', () => {
        it.each([
            [
                'данные последней удачной старше 2 ч',
                NOW,
                cursorRow(minutesAgo(121)),
            ],
            [
                'данные раньше начала местного дня',
                // 14.12 01:10 по Москве; данные — 13.12 23:50: меньше 2 ч, но вчера.
                new Date('2026-12-13T22:10:00Z'),
                cursorRow(new Date('2026-12-13T20:50:00Z')),
            ],
            ['удачной дочитки сегодня не было', NOW, null],
        ])('%s', async (_name, now, cursor) => {
            jest.setSystemTime(now);
            const { gate } = setup({ cursor });
            const pending = gate.prepare(input({ now, from: TODAY }));
            expect(await settledWithin(pending, 39_999)).toBe(false);
            await jest.advanceTimersByTimeAsync(1);
            expect(await pending).toEqual({ ready: true, portalId: 1n });
        });

        it('замок держит перечитка по просьбе человека — ждём', async () => {
            const { gate, holder } = setup();
            holder.value = {
                kind: DAY_STORE_LOCK_KIND.report,
                startedAt: NOW,
            };
            const pending = gate.prepare(input());
            expect(await settledWithin(pending, 39_999)).toBe(false);
            await jest.advanceTimersByTimeAsync(1);
            expect(await pending).toEqual({ ready: true, portalId: 1n });
        });

        it.each([
            ['без early (клиент без progressive)', { early: undefined }],
            ['ожидание short (HTTP)', { wait: 'short' as const }],
        ])('%s — ждём', async (_name, overrides) => {
            const { gate, eventsTopUp } = setup();
            eventsTopUp.topUp.mockImplementation(
                after(10_000, result(DAY_STORE_SYNC_OUTCOME.ok)),
            );
            const pending = gate.prepare(input(overrides));
            expect(await settledWithin(pending, 9_999)).toBe(false);
            await jest.advanceTimersByTimeAsync(1);
            expect(await pending).toEqual({ ready: true, portalId: 1n });
        });

        it('прошлые дни не готовы — сразу «не верим», дочитка не идёт', async () => {
            const { gate, eventsTopUp } = setup({
                missingDays: ['2026-12-05'],
            });
            expect(await gate.prepare(input())).toEqual({
                ready: false,
                reason: 'не готово дней 1 (2026-12-05)',
            });
            expect(eventsTopUp.topUp).not.toHaveBeenCalled();
        });

        it('сбой чтения курсора — ждём, как раньше (а не роняем ответ)', async () => {
            const { gate, syncs } = setup();
            const pending = gate.prepare(input());
            // Попытки за сегодня прочитаны; курсор раннего ответа — уже нет.
            await jest.advanceTimersByTimeAsync(1_000);
            syncs.findDay.mockRejectedValue(new Error('база недоступна'));
            expect(await settledWithin(pending, 38_999)).toBe(false);
            await jest.advanceTimersByTimeAsync(1);
            expect(await pending).toEqual({ ready: true, portalId: 1n });
        });
    });
});

describe('provisionalAsOf: годятся ли данные последней удачной дочитки', () => {
    /** 14.12 01:00 по Москве: местный день начался час назад. */
    const EARLY_MORNING = new Date('2026-12-13T22:00:00Z');
    const DAY_START = new Date('2026-12-13T21:00:00Z');

    it.each([
        ['ровно 2 ч', NOW, minutesAgo(120), minutesAgo(120)],
        ['2 ч и 1 мс', NOW, new Date(minutesAgo(120).getTime() - 1), null],
        ['ровно начало местного дня', EARLY_MORNING, DAY_START, DAY_START],
        [
            'за 1 мс до начала местного дня',
            EARLY_MORNING,
            new Date(DAY_START.getTime() - 1),
            null,
        ],
        ['нет данных', NOW, null, null],
    ])('%s', (_name, now, dataAt, expected) => {
        expect(provisionalAsOf(DOMAIN, TODAY, dataAt, now)).toEqual(expected);
    });

    it('граница дня — по поясу портала (Иркутск +08)', () => {
        const gsirk = 'gsirk.bitrix24.ru';
        // 14.12 00:00 по Иркутску = 13.12 16:00 UTC.
        const now = new Date('2026-12-13T17:00:00Z');
        expect(
            provisionalAsOf(
                gsirk,
                TODAY,
                new Date('2026-12-13T16:00:00Z'),
                now,
            ),
        ).toEqual(new Date('2026-12-13T16:00:00Z'));
        expect(
            provisionalAsOf(
                gsirk,
                TODAY,
                new Date('2026-12-13T15:59:59Z'),
                now,
            ),
        ).toBeNull();
    });
});
