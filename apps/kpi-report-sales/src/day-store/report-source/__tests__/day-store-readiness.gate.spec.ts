import { Logger } from '@nestjs/common';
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
const readyState = (
    day: string,
    source: KpiDaySyncState['source'] = 'events',
): KpiDaySyncState => ({
    day,
    source,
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

const allReady = (
    from: string,
    to: string,
    source: KpiDaySyncState['source'] = 'events',
): KpiDaySyncState[] =>
    enumerateIsoDays(from, to).map(day => readyState(day, source));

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
    const topUp = () =>
        jest.fn(
            (): Promise<DayStoreDayResult> =>
                Promise.resolve({
                    day: TODAY,
                    outcome: DAY_STORE_SYNC_OUTCOME.ok,
                    rows: 1,
                }),
        );
    const eventsTopUp = { topUp: topUp() };
    const callsTopUp = { topUp: topUp() };
    const gate = new DayStoreReadinessGate(
        portals as never,
        syncs as never,
        eventsTopUp as never,
        callsTopUp as never,
    );
    return { gate, syncs, eventsTopUp, callsTopUp };
};

const input = (
    overrides: Partial<DayStoreGateInput> = {},
): DayStoreGateInput => ({
    domain: DOMAIN,
    kind: 'events',
    from: '2026-12-01',
    to: '2026-12-10',
    historyDays: 0,
    now: NOW,
    ...overrides,
});

describe('DayStoreReadinessGate', () => {
    it('закрытый период, все дни готовы — записи: дочитка и для прошлого периода (правки прошлых записей)', async () => {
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
        expect(eventsTopUp.topUp).toHaveBeenCalledWith(DOMAIN, {
            noLockWait: true,
        });
    });

    it('день не готов (нет загрузки или загружен во время самого дня) — не верим, причина словами', async () => {
        const states = allReady('2026-12-01', '2026-12-10').filter(
            item => item.day !== '2026-12-05' && item.day !== '2026-12-06',
        );
        states.push({
            ...readyState('2026-12-06'),
            syncedAt: new Date('2026-12-06T09:00:00Z'),
        });
        const { gate, eventsTopUp } = setup(states);
        expect(await gate.prepare(input())).toEqual({
            ready: false,
            reason: 'не готово дней 2 (2026-12-05, 2026-12-06)',
        });
        expect(eventsTopUp.topUp).not.toHaveBeenCalled();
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
        expect(eventsTopUp.topUp).toHaveBeenCalledWith(DOMAIN, {
            noLockWait: true,
        });
        expect(result.ready).toBe(true);
    });

    it.each([
        DAY_STORE_SYNC_OUTCOME.error,
        DAY_STORE_SYNC_OUTCOME.partial,
        DAY_STORE_SYNC_OUTCOME.locked,
        DAY_STORE_SYNC_OUTCOME.deferred,
        DAY_STORE_SYNC_OUTCOME.unavailable,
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

    it('замок записи занят (идёт загрузка) — сразу из Битрикса, без ожидания', async () => {
        const { gate, eventsTopUp } = setup(
            allReady('2026-12-01', '2026-12-13'),
        );
        eventsTopUp.topUp.mockResolvedValue({
            day: TODAY,
            outcome: DAY_STORE_SYNC_OUTCOME.busy,
            rows: 0,
        });
        const result = await gate.prepare(input({ to: TODAY }));
        expect(result).toEqual({ ready: false, reason: 'идёт загрузка' });
        expect(eventsTopUp.topUp).toHaveBeenCalledWith(DOMAIN, {
            noLockWait: true,
        });
    });

    it('замок занят: кто держит — из исхода дочитки в причину (журнал отчёта)', async () => {
        const { gate, callsTopUp } = setup();
        callsTopUp.topUp.mockResolvedValue({
            day: TODAY,
            outcome: DAY_STORE_SYNC_OUTCOME.busy,
            rows: 0,
            message: 'идёт загрузка (ночная задача, идёт 12 с)',
        });
        const result = await gate.prepare(
            input({ kind: 'calls', from: TODAY, to: TODAY }),
        );
        expect(result).toEqual({
            ready: false,
            reason: 'идёт загрузка (ночная задача, идёт 12 с)',
        });
    });

    describe('отчёт не стоит за долгой дочиткой', () => {
        const states = allReady('2026-12-01', '2026-12-13');
        const never = (): Promise<DayStoreDayResult> =>
            new Promise<DayStoreDayResult>(() => undefined);

        afterEach(() => jest.useRealTimers());

        it('удачная дочитка меньше 5 минут назад — верим сразу, дочитку не запускаем', async () => {
            const { gate, eventsTopUp } = setup(states, [
                attempt('topup', 1),
                attempt('topup_error', 3),
            ]);
            expect(await gate.prepare(input({ to: TODAY }))).toEqual({
                ready: true,
                portalId: 1n,
            });
            expect(eventsTopUp.topUp).not.toHaveBeenCalled();
        });

        it('удачная 5–15 минут назад — верим сразу, дочитка в фоне (отчёт её не ждёт)', async () => {
            const { gate, eventsTopUp } = setup(states, [attempt('topup', 10)]);
            eventsTopUp.topUp.mockImplementation(never);
            expect(await gate.prepare(input({ to: TODAY }))).toEqual({
                ready: true,
                portalId: 1n,
            });
            expect(eventsTopUp.topUp).toHaveBeenCalledWith(DOMAIN, {
                noLockWait: true,
            });
        });

        it('фоновая дочитка уже идёт — второй отчёт не ставит вторую', async () => {
            const { gate, eventsTopUp } = setup(states, [attempt('topup', 10)]);
            eventsTopUp.topUp.mockImplementation(never);
            await gate.prepare(input({ to: TODAY }));
            await gate.prepare(input({ from: '2026-12-02', to: TODAY }));
            expect(eventsTopUp.topUp).toHaveBeenCalledTimes(1);
        });

        it('удачная старше 15 минут — ждём дочитку; успела за 20 с — верим', async () => {
            const { gate, eventsTopUp } = setup(states, [attempt('topup', 16)]);
            expect((await gate.prepare(input({ to: TODAY }))).ready).toBe(true);
            expect(eventsTopUp.topUp).toHaveBeenCalledTimes(1);
        });

        it('удачной сегодня не было, дочитка идёт дольше 20 с — из Битрикса, без ожидания сверх 20 с', async () => {
            jest.useFakeTimers({ now: NOW });
            const { gate, eventsTopUp } = setup(states);
            eventsTopUp.topUp.mockImplementation(never);
            let settled = false;
            const pending = gate.prepare(input({ to: TODAY })).then(result => {
                settled = true;
                return result;
            });
            await jest.advanceTimersByTimeAsync(19_000);
            expect(settled).toBe(false);
            await jest.advanceTimersByTimeAsync(1_000);
            expect(await pending).toEqual({
                ready: false,
                reason: 'дочитка идёт дольше 20 с — досчитает в фоне',
            });
        });

        it('пока ждём, дочитку сделала соседка — верим, только если последняя попытка удачна', async () => {
            const throttled = {
                day: TODAY,
                outcome: DAY_STORE_SYNC_OUTCOME.throttled,
                rows: 0,
            };
            const ok = setup(states);
            ok.eventsTopUp.topUp.mockResolvedValue(throttled);
            ok.syncs.findDay
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce(attempt('topup', 0))
                .mockResolvedValueOnce(null);
            expect((await ok.gate.prepare(input({ to: TODAY }))).ready).toBe(
                true,
            );

            const nothing = setup(states);
            nothing.eventsTopUp.topUp.mockResolvedValue(throttled);
            expect(await nothing.gate.prepare(input({ to: TODAY }))).toEqual({
                ready: false,
                reason: 'дочитки за сегодня ещё не было',
            });
        });

        it('последняя попытка неудачна меньше 5 минут назад — из Битрикса, новую дочитку не запускаем', async () => {
            const failed = setup(states, [
                attempt('topup', 4),
                attempt('topup_error', 2),
            ]);
            expect(await failed.gate.prepare(input({ to: TODAY }))).toEqual({
                ready: false,
                reason: 'последняя дочитка за сегодня неудачна',
            });
            expect(failed.eventsTopUp.topUp).not.toHaveBeenCalled();

            const onlyError = setup(states, [attempt('topup_error', 2)]);
            expect(
                (await onlyError.gate.prepare(input({ to: TODAY }))).ready,
            ).toBe(false);
        });

        it('последняя неудачна давно — свежей удачной нет: новая дочитка с ожиданием; снова неудача — из Битрикса', async () => {
            const { gate, eventsTopUp } = setup(states, [
                attempt('topup', 12),
                attempt('topup_error', 8),
            ]);
            eventsTopUp.topUp.mockResolvedValue({
                day: TODAY,
                outcome: DAY_STORE_SYNC_OUTCOME.error,
                rows: 0,
                message: 'обрыв',
            });
            expect(await gate.prepare(input({ to: TODAY }))).toEqual({
                ready: false,
                reason: 'дочитка не удалась: 2026-12-14 error (обрыв)',
            });
            expect(eventsTopUp.topUp).toHaveBeenCalledTimes(1);
        });

        it('дочитка упала исключением — warn и из Битрикса, не исключение наружу', async () => {
            const warn = jest
                .spyOn(Logger.prototype, 'warn')
                .mockImplementation(() => undefined);
            const { gate, eventsTopUp } = setup(states);
            eventsTopUp.topUp.mockRejectedValue(new Error('Redis недоступен'));
            const result = await gate.prepare(input({ to: TODAY }));
            expect(result).toEqual({
                ready: false,
                reason: expect.stringContaining('Redis недоступен') as string,
            });
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('дочитка: упала — Redis недоступен'),
            );
            warn.mockRestore();
        });
    });

    it('телефония за прошлый период — без дочитки (её окно — только сегодня)', async () => {
        const { gate, callsTopUp } = setup(
            allReady('2026-12-01', '2026-12-10', 'calls'),
        );
        expect((await gate.prepare(input({ kind: 'calls' }))).ready).toBe(true);
        expect(callsTopUp.topUp).not.toHaveBeenCalled();
    });

    it('телефония: полная загрузка раньше «конец дня + 2 часа» — день не готов', async () => {
        // 01:00 МСК следующего дня — длинный звонок мог ещё не попасть в статистику.
        const early: KpiDaySyncState = {
            ...readyState('2026-12-10', 'calls'),
            syncedAt: new Date('2026-12-10T22:00:00Z'),
        };
        const { gate } = setup([early]);
        const result = await gate.prepare(
            input({ kind: 'calls', from: '2026-12-10', to: '2026-12-10' }),
        );
        expect(result).toEqual({
            ready: false,
            reason: 'не готово дней 1 (2026-12-10)',
        });
    });

    it('телефония — свои строки состояния (calls) и дочитка, если период задевает сегодня', async () => {
        const { gate, syncs, callsTopUp, eventsTopUp } = setup(
            allReady('2026-12-01', '2026-12-13', 'calls'),
        );
        await gate.prepare(input({ kind: 'calls', to: TODAY }));
        expect(syncs.listRange).toHaveBeenCalledWith(
            1n,
            '2026-12-01',
            '2026-12-13',
            'calls',
        );
        expect(callsTopUp.topUp).toHaveBeenCalledWith(DOMAIN, {
            noLockWait: true,
        });
        expect(eventsTopUp.topUp).not.toHaveBeenCalled();
    });
});
