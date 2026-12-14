import {
    enumerateIsoDays,
    shiftIsoDay,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../../lib/day-store-sync.types';
import {
    DayStoreReadinessGate,
    type DayStoreGateInput,
} from '../day-store-readiness.gate';

/** april-garant — Москва: 14.12.2026 15:00 местного. */
const DOMAIN = 'april-garant.bitrix24.ru';
const NOW = new Date('2026-12-14T12:00:00Z');
const TODAY = '2026-12-14';

/** Полная загрузка после конца дня (06:00 МСК следующего дня). */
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

const attempt = (
    source: KpiDaySyncState['source'],
    minutesAgo: number,
): KpiDaySyncState => ({
    ...readyState(TODAY),
    source,
    attemptedAt: new Date(NOW.getTime() - minutesAgo * 60_000),
});

const ok = (day: string): DayStoreDayResult => ({
    day,
    outcome: DAY_STORE_SYNC_OUTCOME.ok,
    rows: 1,
});

const setup = (
    states: KpiDaySyncState[] = [],
    attempts: KpiDaySyncState[] = [],
) => {
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const syncs = {
        listRange: jest.fn(
            (
                _portal: bigint,
                from: string,
                to: string,
            ): Promise<KpiDaySyncState[]> =>
                Promise.resolve(
                    states.filter(item => item.day >= from && item.day <= to),
                ),
        ),
        findDay: jest.fn((_portal: bigint, _day: string, source: string) =>
            Promise.resolve(
                attempts.find(item => item.source === source) ?? null,
            ),
        ),
    };
    const syncDays = () =>
        jest.fn((_domain: string, days: string[]) =>
            Promise.resolve(days.map(ok)),
        );
    const topUp = () =>
        jest.fn((): Promise<DayStoreDayResult> => Promise.resolve(ok(TODAY)));
    const eventsSync = { syncDays: syncDays() };
    const eventsTopUp = { topUp: topUp() };
    const callsSync = { syncDays: syncDays() };
    const callsTopUp = { topUp: topUp() };
    const gate = new DayStoreReadinessGate(
        portals as never,
        syncs as never,
        eventsSync as never,
        eventsTopUp as never,
        callsSync as never,
        callsTopUp as never,
    );
    return { gate, syncs, eventsSync, eventsTopUp, callsSync, callsTopUp };
};

const input = (
    overrides: Partial<DayStoreGateInput> = {},
): DayStoreGateInput => ({
    domain: DOMAIN,
    kind: 'events',
    from: '2026-12-01',
    to: '2026-12-10',
    historyDays: 0,
    forceRefresh: false,
    now: NOW,
    ...overrides,
});

const allReady = (from: string, to: string): KpiDaySyncState[] =>
    enumerateIsoDays(from, to).map(readyState);

describe('DayStoreReadinessGate', () => {
    it('закрытый период, все дни готовы — верим, дочитки нет', async () => {
        const { gate, syncs, eventsTopUp } = setup(
            allReady('2026-12-01', '2026-12-10'),
        );
        expect(await gate.prepare(input())).toEqual({
            ready: true,
            portalId: 1n,
        });
        expect(syncs.listRange).toHaveBeenCalledWith(
            1n,
            '2026-12-01',
            '2026-12-10',
            'events',
        );
        expect(eventsTopUp.topUp).not.toHaveBeenCalled();
    });

    it('день не готов (нет загрузки или загружен во время самого дня) — не верим, причина словами', async () => {
        const states = allReady('2026-12-01', '2026-12-10').filter(
            item => item.day !== '2026-12-05' && item.day !== '2026-12-06',
        );
        states.push({
            ...readyState('2026-12-06'),
            syncedAt: new Date('2026-12-06T09:00:00Z'),
        });
        const { gate } = setup(states);
        const result = await gate.prepare(input());
        expect(result).toEqual({
            ready: false,
            reason: 'не готово дней 2 (2026-12-05, 2026-12-06)',
        });
    });

    it('«К исполнению»: готовы и 90 дней до начала периода', async () => {
        const { gate, syncs } = setup(allReady('2026-09-02', '2026-12-10'));
        const result = await gate.prepare(input({ historyDays: 90 }));
        expect(result.ready).toBe(true);
        expect(syncs.listRange).toHaveBeenCalledWith(
            1n,
            '2026-09-02',
            '2026-12-10',
            'events',
        );
        const { gate: short } = setup(allReady('2026-10-01', '2026-12-10'));
        expect((await short.prepare(input({ historyDays: 90 }))).ready).toBe(
            false,
        );
    });

    it('период с сегодня: прошедшие дни — до вчерашнего, затем дочитка; удалась — верим', async () => {
        const { gate, syncs, eventsTopUp } = setup(
            allReady('2026-12-01', '2026-12-13'),
        );
        const result = await gate.prepare(input({ to: '2026-12-31' }));
        expect(syncs.listRange).toHaveBeenCalledWith(
            1n,
            '2026-12-01',
            '2026-12-13',
            'events',
        );
        expect(eventsTopUp.topUp).toHaveBeenCalledWith(DOMAIN);
        expect(result.ready).toBe(true);
    });

    it.each([
        DAY_STORE_SYNC_OUTCOME.error,
        DAY_STORE_SYNC_OUTCOME.partial,
        DAY_STORE_SYNC_OUTCOME.locked,
    ])('дочитка %s — не верим', async outcome => {
        const { gate, eventsTopUp } = setup(
            allReady('2026-12-01', '2026-12-13'),
        );
        eventsTopUp.topUp.mockResolvedValue({ day: TODAY, outcome, rows: 0 });
        const result = await gate.prepare(input({ to: TODAY }));
        expect(result).toEqual({
            ready: false,
            reason: expect.stringContaining('дочитка не удалась') as string,
        });
    });

    it('дочитка недавно была: верим, только если последняя попытка удачна', async () => {
        const states = allReady('2026-12-01', '2026-12-13');
        const throttled = {
            day: TODAY,
            outcome: DAY_STORE_SYNC_OUTCOME.throttled,
            rows: 0,
        };
        const fresh = setup(states, [
            attempt('topup', 1),
            attempt('topup_error', 3),
        ]);
        fresh.eventsTopUp.topUp.mockResolvedValue(throttled);
        expect((await fresh.gate.prepare(input({ to: TODAY }))).ready).toBe(
            true,
        );

        const failed = setup(states, [
            attempt('topup', 4),
            attempt('topup_error', 2),
        ]);
        failed.eventsTopUp.topUp.mockResolvedValue(throttled);
        expect(await failed.gate.prepare(input({ to: TODAY }))).toEqual({
            ready: false,
            reason: 'последняя дочитка за сегодня неудачна',
        });

        const never = setup(states, [attempt('topup_error', 2)]);
        never.eventsTopUp.topUp.mockResolvedValue(throttled);
        expect((await never.gate.prepare(input({ to: TODAY }))).ready).toBe(
            false,
        );
    });

    it('«Пересчитать»: дни периода до сегодня перечитываются, потом проверка; сбой перечитки — не верим', async () => {
        const { gate, eventsSync } = setup(
            allReady('2026-12-01', '2026-12-13'),
        );
        const result = await gate.prepare(
            input({ from: '2026-12-12', to: '2026-12-20', forceRefresh: true }),
        );
        expect(eventsSync.syncDays).toHaveBeenCalledWith(DOMAIN, [
            '2026-12-12',
            '2026-12-13',
            '2026-12-14',
        ]);
        expect(result.ready).toBe(true);

        eventsSync.syncDays.mockResolvedValueOnce([
            {
                day: '2026-12-12',
                outcome: DAY_STORE_SYNC_OUTCOME.error,
                rows: 0,
                message: 'обрыв',
            },
        ]);
        const failed = await gate.prepare(
            input({ from: '2026-12-12', to: '2026-12-13', forceRefresh: true }),
        );
        expect(failed).toEqual({
            ready: false,
            reason: 'перечитка не удалась: 2026-12-12 error (обрыв)',
        });
    });

    it('«Пересчитать» за период длиннее 93 дней — считаем из Битрикса, без перечитки', async () => {
        const { gate, eventsSync } = setup();
        const result = await gate.prepare(
            input({ from: '2026-01-01', to: '2026-12-10', forceRefresh: true }),
        );
        expect(result.ready).toBe(false);
        expect(eventsSync.syncDays).not.toHaveBeenCalled();
    });

    it('телефония — свои загрузки, дочитка и строки состояния (calls)', async () => {
        const { gate, syncs, callsSync, callsTopUp, eventsTopUp } = setup(
            allReady('2026-12-01', '2026-12-13').map(item => ({
                ...item,
                source: 'calls' as const,
            })),
        );
        await gate.prepare(
            input({
                kind: 'calls',
                to: TODAY,
                forceRefresh: true,
                from: TODAY,
            }),
        );
        expect(callsSync.syncDays).toHaveBeenCalledWith(DOMAIN, [TODAY]);
        expect(callsTopUp.topUp).toHaveBeenCalledWith(DOMAIN);
        expect(eventsTopUp.topUp).not.toHaveBeenCalled();
        await gate.prepare(input({ kind: 'calls' }));
        expect(syncs.listRange).toHaveBeenLastCalledWith(
            1n,
            '2026-12-01',
            '2026-12-10',
            'calls',
        );
    });
});
