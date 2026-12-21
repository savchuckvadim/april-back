import { enumerateIsoDays, type KpiDaySyncState } from '@lib/kpi-day-store';
import { KpiSheetReadinessService } from '../rows/kpi-sheet-readiness.service';

/** alfacentr — Новосибирск (UTC+7): конец дня D — D 17:00 UTC. */
const DOMAIN = 'alfacentr.bitrix24.ru';
const TODAY = '2026-12-21';

const state = (
    day: string,
    source: 'events' | 'calls',
    syncedAt: string,
    status: 'ok' | 'error' = 'ok',
): KpiDaySyncState => ({
    day,
    source,
    status,
    rowsCount: 10,
    syncedAt: new Date(syncedAt),
    attemptedAt: new Date(syncedAt),
    closedAt: null,
    error: null,
    checkResult: null,
    emptyReadMark: null,
});

/** Ночная перечитка в 02:30 местного (19:30 UTC накануне) — день готов. */
const nightly = (day: string, source: 'events' | 'calls'): KpiDaySyncState => {
    const [year, month, date] = day.split('-').map(Number);
    const next = new Date(Date.UTC(year, month - 1, date + 1, 19, 30));
    return state(day, source, next.toISOString());
};

const setup = (
    events: KpiDaySyncState[],
    calls: KpiDaySyncState[],
    outcomes: { events?: string; calls?: string } = {},
) => {
    const syncs = {
        listRange: jest.fn(
            (_p: bigint, _f: string, _t: string, source: string) =>
                Promise.resolve(source === 'events' ? events : calls),
        ),
    };
    const topUps = {
        topUp: jest.fn(() =>
            Promise.resolve({
                day: TODAY,
                outcome: outcomes.events ?? 'ok',
                rows: 1,
            }),
        ),
    };
    const callsTopUps = {
        topUp: jest.fn(() =>
            Promise.resolve({
                day: TODAY,
                outcome: outcomes.calls ?? 'ok',
                rows: 1,
            }),
        ),
    };
    return {
        service: new KpiSheetReadinessService(
            syncs as never,
            topUps as never,
            callsTopUps as never,
        ),
        topUps,
        callsTopUps,
    };
};

const history = (to: string): KpiDaySyncState[] =>
    enumerateIsoDays('2026-09-01', to).map(day => nightly(day, 'events'));

describe('KpiSheetReadinessService', () => {
    it('прошлые дни: полная загрузка после конца дня — готов; до конца или ошибка — нет; Битрикс не трогается', async () => {
        const events = [
            ...history('2026-12-18'),
            nightly('2026-12-19', 'events'),
            // Загрузка 20-го до конца местного дня (16:00 UTC = 23:00 Новосибирска).
            state('2026-12-20', 'events', '2026-12-20T16:00:00.000Z'),
        ];
        const calls = [
            nightly('2026-12-19', 'calls'),
            state('2026-12-20', 'calls', '2026-12-21T19:30:00.000Z', 'error'),
        ];
        const { service, topUps } = setup(events, calls);
        const result = await service.check(
            DOMAIN,
            1n,
            ['2026-12-19', '2026-12-20'],
            TODAY,
        );
        expect(result.get('2026-12-19')).toEqual({
            events: true,
            calls: true,
            dueReady: true,
        });
        expect(result.get('2026-12-20')).toEqual({
            events: false,
            calls: false,
            dueReady: true,
        });
        expect(topUps.topUp).not.toHaveBeenCalled();
    });

    it('телефония — с запасом 2 часа после конца дня', async () => {
        const events = [...history('2026-12-19')];
        // Конец 19-го — 17:00 UTC; загрузка в 18:00 UTC — раньше запаса.
        const calls = [
            state('2026-12-19', 'calls', '2026-12-19T18:00:00.000Z'),
        ];
        const { service } = setup(events, calls);
        const result = await service.check(DOMAIN, 1n, ['2026-12-19'], TODAY);
        expect(result.get('2026-12-19')).toEqual(
            expect.objectContaining({ events: true, calls: false }),
        );
    });

    it('«К исполнению» — только при готовых 90 днях до дня', async () => {
        const events = enumerateIsoDays('2026-12-01', '2026-12-19').map(day =>
            nightly(day, 'events'),
        );
        const { service } = setup(events, []);
        const result = await service.check(DOMAIN, 1n, ['2026-12-19'], TODAY);
        expect(result.get('2026-12-19')?.dueReady).toBe(false);
    });

    it('сегодня — после дочитки записей и звонков; неудачная дочитка — не готов', async () => {
        const { service, topUps, callsTopUps } = setup(
            history('2026-12-20'),
            [],
            {
                events: 'throttled',
                calls: 'error',
            },
        );
        const result = await service.check(DOMAIN, 1n, [TODAY], TODAY);
        expect(topUps.topUp).toHaveBeenCalledWith(DOMAIN);
        expect(callsTopUps.topUp).toHaveBeenCalledWith(DOMAIN);
        expect(result.get(TODAY)).toEqual({
            events: true,
            calls: false,
            dueReady: true,
        });
        const failed = setup(history('2026-12-20'), [], { events: 'locked' });
        expect(
            (await failed.service.check(DOMAIN, 1n, [TODAY], TODAY)).get(TODAY)
                ?.events,
        ).toBe(false);
    });
});
