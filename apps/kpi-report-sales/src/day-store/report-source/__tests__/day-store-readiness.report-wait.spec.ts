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
import {
    DayStoreReadinessGate,
    type DayStoreGateInput,
} from '../day-store-readiness.gate';

/**
 * Ворота: отчёт ждёт идущую дочитку до 180 с и не пересчитывает месяц из
 * Битрикса, дайджест — как раньше (22.12.2026, решение владельца).
 */
const DOMAIN = 'april-garant.bitrix24.ru';
const NOW = new Date('2026-12-14T12:00:00Z');
const TODAY = '2026-12-14';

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

const never = (): Promise<DayStoreDayResult> => new Promise(() => undefined);

const setup = () => {
    const states = enumerateIsoDays('2026-12-01', '2026-12-13').map(readyState);
    const syncs = {
        listRange: jest.fn(() => Promise.resolve(states)),
        findDay: jest.fn(() => Promise.resolve(null)),
    };
    const eventsTopUp = { topUp: jest.fn(never) };
    const holder: { value: DayStoreLockHolder | null } = { value: null };
    const locks = { holder: jest.fn(() => Promise.resolve(holder.value)) };
    const gate = new DayStoreReadinessGate(
        { requirePortalId: () => Promise.resolve(1n) } as never,
        syncs as never,
        new DayStoreTopUpRegistry(
            eventsTopUp as never,
            {
                topUp: jest.fn(),
            } as never,
        ),
        locks as never,
    );
    return { gate, eventsTopUp, holder };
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
    asker: 'report',
    ...overrides,
});

const holderOf = (kind: DayStoreLockHolder['kind']): DayStoreLockHolder => ({
    kind,
    startedAt: NOW,
});

describe('DayStoreReadinessGate: ожидание дочитки отчётом', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    it('отчёт ждёт дочитку дольше 20 с (100 с) и берёт хранилище', async () => {
        jest.useFakeTimers({ now: NOW });
        const { gate, eventsTopUp } = setup();
        eventsTopUp.topUp.mockImplementation(
            after(100_000, result(DAY_STORE_SYNC_OUTCOME.ok)),
        );
        const pending = gate.prepare(input());
        await jest.advanceTimersByTimeAsync(99_000);
        let settled = false;
        void pending.then(() => (settled = true));
        await jest.advanceTimersByTimeAsync(0);
        expect(settled).toBe(false);
        await jest.advanceTimersByTimeAsync(1_000);
        expect(await pending).toEqual({ ready: true, portalId: 1n });
    });

    it.each([
        ['открытый период', TODAY],
        ['закрытый период', '2026-12-10'],
    ])('%s: не успела за 180 с — из Битрикса', async (_name, to) => {
        jest.useFakeTimers({ now: NOW });
        const { gate } = setup();
        const pending = gate.prepare(input({ to }));
        await jest.advanceTimersByTimeAsync(179_000);
        let settled = false;
        void pending.then(() => (settled = true));
        await jest.advanceTimersByTimeAsync(0);
        expect(settled).toBe(false);
        await jest.advanceTimersByTimeAsync(1_000);
        expect(await pending).toEqual({
            ready: false,
            reason: 'дочитка идёт дольше 180 с — досчитает в фоне',
        });
    });

    it('дайджест ждёт, как раньше: 20 с', async () => {
        jest.useFakeTimers({ now: NOW });
        const { gate } = setup();
        const pending = gate.prepare(input({ asker: 'digest' }));
        await jest.advanceTimersByTimeAsync(20_000);
        expect(await pending).toEqual({
            ready: false,
            reason: 'дочитка идёт дольше 20 с — досчитает в фоне',
        });
    });

    it('замок держит короткая дочитка соседки: ждём дальше и берём хранилище, когда она закончила', async () => {
        jest.useFakeTimers({ now: NOW });
        const { gate, eventsTopUp, holder } = setup();
        holder.value = holderOf(DAY_STORE_LOCK_KIND.topUp);
        eventsTopUp.topUp
            .mockImplementationOnce(
                after(
                    15_000,
                    result(DAY_STORE_SYNC_OUTCOME.busy, 'идёт загрузка'),
                ),
            )
            .mockImplementationOnce(
                after(1_000, result(DAY_STORE_SYNC_OUTCOME.ok)),
            );
        const pending = gate.prepare(input());
        await jest.advanceTimersByTimeAsync(16_000);
        expect(await pending).toEqual({ ready: true, portalId: 1n });
        expect(eventsTopUp.topUp).toHaveBeenCalledTimes(2);
    });

    it('соседка закончила, попытка уже записана (throttled) — перепроверка попыток', async () => {
        jest.useFakeTimers({ now: NOW });
        const { gate, eventsTopUp, holder } = setup();
        holder.value = holderOf(DAY_STORE_LOCK_KIND.callsTopUp);
        eventsTopUp.topUp
            .mockResolvedValueOnce(result(DAY_STORE_SYNC_OUTCOME.busy))
            .mockResolvedValueOnce(result(DAY_STORE_SYNC_OUTCOME.throttled));
        const outcome = await gate.prepare(input());
        // Удачной дочитки за сегодня нет — перепроверка не верит.
        expect(outcome).toEqual({
            ready: false,
            reason: 'дочитки за сегодня ещё не было',
        });
        expect(eventsTopUp.topUp).toHaveBeenCalledTimes(2);
    });

    it('короткая соседка держит замок все 180 с — срок вышел, из Битрикса', async () => {
        jest.useFakeTimers({ now: NOW });
        const { gate, eventsTopUp, holder } = setup();
        holder.value = holderOf(DAY_STORE_LOCK_KIND.topUp);
        eventsTopUp.topUp.mockImplementation(
            after(15_000, result(DAY_STORE_SYNC_OUTCOME.busy, 'занято')),
        );
        const pending = gate.prepare(input());
        await jest.advanceTimersByTimeAsync(180_000);
        expect(await pending).toEqual({
            ready: false,
            reason: 'дочитка идёт дольше 180 с — досчитает в фоне',
        });
    });

    it('замок держит долгая работа (загрузка истории) — «идёт загрузка», без ожидания', async () => {
        const { gate, eventsTopUp, holder } = setup();
        holder.value = holderOf(DAY_STORE_LOCK_KIND.backfill);
        eventsTopUp.topUp.mockResolvedValue(
            result(DAY_STORE_SYNC_OUTCOME.busy, 'идёт загрузка (история)'),
        );
        expect(await gate.prepare(input())).toEqual({
            ready: false,
            reason: 'идёт загрузка (история)',
        });
        expect(eventsTopUp.topUp).toHaveBeenCalledTimes(1);
    });

    it('дочитка упала — из Битрикса, как раньше', async () => {
        const { gate, eventsTopUp } = setup();
        eventsTopUp.topUp.mockResolvedValue(
            result(DAY_STORE_SYNC_OUTCOME.error, 'обрыв'),
        );
        expect(await gate.prepare(input())).toEqual({
            ready: false,
            reason: 'дочитка не удалась: 2026-12-14 error (обрыв)',
        });
    });
});
