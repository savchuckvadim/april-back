import { enumerateIsoDays, type KpiDaySyncState } from '@lib/kpi-day-store';
import { DayStoreTopUpRegistry } from '../../day-store/services/day-store-top-up-registry.service';
import { KpiSheetDeferredError } from '../lib/kpi-sheet-deferred.error';
import { KpiSheetReadinessService } from '../rows/kpi-sheet-readiness.service';

/** alfacentr — Новосибирск (UTC+7): конец дня D — D 17:00 UTC. */
const DOMAIN = 'alfacentr.bitrix24.ru';
const TODAY = '2026-12-21';
const NOW = new Date('2026-12-21T08:00:00.000Z');

const state = (
    day: string,
    source: string,
    syncedAt: string,
    status: 'ok' | 'error' = 'ok',
): KpiDaySyncState => ({
    day,
    source: source as KpiDaySyncState['source'],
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

interface SetupOptions {
    outcomes?: { events?: string; calls?: string };
    /** Строки дочитки за сегодня: источник → момент попытки. */
    attempts?: Record<string, string>;
    holder?: { kind: string; startedAt: Date } | null;
}

const setup = (
    events: KpiDaySyncState[],
    calls: KpiDaySyncState[],
    options: SetupOptions = {},
) => {
    const syncs = {
        listRange: jest.fn(
            (_p: bigint, _f: string, _t: string, source: string) =>
                Promise.resolve(source === 'events' ? events : calls),
        ),
        findDay: jest.fn((_p: bigint, day: string, source: string) => {
            const at = options.attempts?.[source];
            return Promise.resolve(at ? state(day, source, at) : null);
        }),
    };
    const result = (outcome: string | undefined) =>
        Promise.resolve({ day: TODAY, outcome: outcome ?? 'ok', rows: 1 });
    const topUps = {
        topUp: jest.fn(() => result(options.outcomes?.events)),
    };
    const callsTopUps = {
        topUp: jest.fn(() => result(options.outcomes?.calls)),
    };
    const locks = {
        holder: jest.fn(() => Promise.resolve(options.holder ?? null)),
    };
    return {
        service: new KpiSheetReadinessService(
            syncs as never,
            new DayStoreTopUpRegistry(topUps as never, callsTopUps as never),
            locks as never,
        ),
        syncs,
        topUps,
        callsTopUps,
    };
};

const history = (to: string): KpiDaySyncState[] =>
    enumerateIsoDays('2026-09-01', to).map(day => nightly(day, 'events'));

/** Ночь и кнопка — повтор при неудачной дочитке; ежечасная строка — нет. */
const RETRY = { retryFailedTopUp: true };
const HOURLY = { retryFailedTopUp: false };

/** Полночь 21.12 по Новосибирску — 20.12 17:00 UTC. */
const AFTER_MIDNIGHT = '2026-12-20T19:30:00.000Z';
const BEFORE_MIDNIGHT = '2026-12-20T16:30:00.000Z';

describe('KpiSheetReadinessService', () => {
    it('прошлые дни: полная загрузка после конца дня — готов; до конца или ошибка — нет; одна дочитка событий за запуск', async () => {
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
        const { service, topUps, callsTopUps } = setup(events, calls);
        const result = await service.check(
            DOMAIN,
            1n,
            ['2026-12-19', '2026-12-20'],
            TODAY,
            NOW,
            RETRY,
        );
        expect(result.days.get('2026-12-19')).toEqual({
            events: true,
            notReady: null,
            calls: true,
            dueReady: true,
        });
        expect(result.days.get('2026-12-20')).toEqual({
            events: false,
            notReady: 'day_not_ready',
            calls: false,
            dueReady: true,
        });
        expect(result.retry).toBeNull();
        expect(topUps.topUp).toHaveBeenCalledTimes(1);
        expect(topUps.topUp).toHaveBeenCalledWith(DOMAIN, { noLockWait: true });
        // Сегодня не пишется — звонки не дочитываются.
        expect(callsTopUps.topUp).not.toHaveBeenCalled();
    });

    it('телефония — с запасом 2 часа после конца дня', async () => {
        const events = [...history('2026-12-19')];
        // Конец 19-го — 17:00 UTC; загрузка в 18:00 UTC — раньше запаса.
        const calls = [
            state('2026-12-19', 'calls', '2026-12-19T18:00:00.000Z'),
        ];
        const { service } = setup(events, calls);
        const result = await service.check(
            DOMAIN,
            1n,
            ['2026-12-19'],
            TODAY,
            NOW,
            RETRY,
        );
        expect(result.days.get('2026-12-19')).toEqual(
            expect.objectContaining({ events: true, calls: false }),
        );
    });

    it('«К исполнению» — только при готовых 90 днях до дня', async () => {
        const events = enumerateIsoDays('2026-12-01', '2026-12-19').map(day =>
            nightly(day, 'events'),
        );
        const { service } = setup(events, []);
        const result = await service.check(
            DOMAIN,
            1n,
            ['2026-12-19'],
            TODAY,
            NOW,
            RETRY,
        );
        expect(result.days.get('2026-12-19')?.dueReady).toBe(false);
    });

    it('сегодня: throttled после удачной дочитки — верим; звонки с ошибкой — колонки звонков не трогаем', async () => {
        const { service, topUps, callsTopUps } = setup(
            history('2026-12-20'),
            [],
            {
                outcomes: { events: 'throttled', calls: 'error' },
                attempts: { topup: '2026-12-21T07:58:00.000Z' },
            },
        );
        const result = await service.check(
            DOMAIN,
            1n,
            [TODAY],
            TODAY,
            NOW,
            RETRY,
        );
        expect(topUps.topUp).toHaveBeenCalledWith(DOMAIN, { noLockWait: true });
        expect(callsTopUps.topUp).toHaveBeenCalledWith(DOMAIN, {
            noLockWait: true,
        });
        expect(result.days.get(TODAY)).toEqual({
            events: true,
            notReady: null,
            calls: false,
            dueReady: true,
        });
        expect(result.retry).toBeNull();
    });

    it('throttled, но последняя попытка упала (или удачной сегодня не было) — сегодня не верим', async () => {
        const failedLast = setup(history('2026-12-20'), [], {
            outcomes: { events: 'throttled' },
            attempts: {
                topup: '2026-12-21T07:00:00.000Z',
                topup_error: '2026-12-21T07:58:00.000Z',
            },
        });
        const result = await failedLast.service.check(
            DOMAIN,
            1n,
            [TODAY],
            TODAY,
            NOW,
            HOURLY,
        );
        expect(result.days.get(TODAY)).toEqual(
            expect.objectContaining({
                events: false,
                notReady: 'store_top_up_failed',
            }),
        );
        const noSuccess = setup(history('2026-12-20'), [], {
            outcomes: { events: 'throttled' },
        });
        expect(
            (
                await noSuccess.service.check(
                    DOMAIN,
                    1n,
                    [TODAY],
                    TODAY,
                    NOW,
                    HOURLY,
                )
            ).days.get(TODAY)?.events,
        ).toBe(false);
    });

    it.each(['partial', 'deferred', 'error', 'locked', 'unavailable'])(
        'ежечасная сегодняшняя строка, дочитка %s — не готово, без повтора (повторит следующий час)',
        async outcome => {
            const { service } = setup(history('2026-12-20'), [], {
                outcomes: { events: outcome },
            });
            const result = await service.check(
                DOMAIN,
                1n,
                [TODAY],
                TODAY,
                NOW,
                HOURLY,
            );
            expect(result.days.get(TODAY)).toEqual(
                expect.objectContaining({
                    events: false,
                    notReady: 'store_top_up_failed',
                }),
            );
            expect(result.retry).toBeNull();
        },
    );

    it('ночь, дочитка упала, полные загрузки дней — после местной полуночи (ночная перечитка) — дни пишутся, повтора нет', async () => {
        const events = [
            ...history('2026-12-17'),
            state('2026-12-18', 'events', AFTER_MIDNIGHT),
            state('2026-12-19', 'events', AFTER_MIDNIGHT),
            state('2026-12-20', 'events', AFTER_MIDNIGHT),
        ];
        const { service } = setup(events, [], {
            outcomes: { events: 'error' },
        });
        const result = await service.check(
            DOMAIN,
            1n,
            ['2026-12-18', '2026-12-19', '2026-12-20'],
            TODAY,
            NOW,
            RETRY,
        );
        expect([...result.days.values()].map(day => day.events)).toEqual([
            true,
            true,
            true,
        ]);
        expect(result.retry).toBeNull();
    });

    it.each(['error', 'partial', 'deferred', 'unavailable', 'locked'])(
        'кнопка по старым дням, дочитка %s — старым дням не верим, повтор джобы с причиной; свежий день пишется',
        async outcome => {
            const events = [
                ...history('2026-11-30'),
                state('2026-12-01', 'events', '2026-12-02T19:30:00.000Z'),
                state('2026-12-02', 'events', BEFORE_MIDNIGHT),
                state('2026-12-20', 'events', AFTER_MIDNIGHT),
            ];
            const { service } = setup(events, [], {
                outcomes: { events: outcome },
            });
            const result = await service.check(
                DOMAIN,
                1n,
                ['2026-12-01', '2026-12-02', '2026-12-20'],
                TODAY,
                NOW,
                RETRY,
            );
            expect(result.days.get('2026-12-01')).toEqual(
                expect.objectContaining({
                    events: false,
                    notReady: 'store_top_up_failed',
                }),
            );
            expect(result.days.get('2026-12-20')?.events).toBe(true);
            expect(result.retry).toEqual({
                days: ['2026-12-01', '2026-12-02'],
                reason: `дочитка (events) — ${outcome}`,
            });
        },
    );

    it('кнопка с сегодняшним днём, дочитка упала — сегодня в повторе', async () => {
        const { service } = setup(history('2026-12-20'), [], {
            outcomes: { events: 'partial' },
        });
        const result = await service.check(
            DOMAIN,
            1n,
            [TODAY],
            TODAY,
            NOW,
            RETRY,
        );
        expect(result.retry?.days).toEqual([TODAY]);
    });

    it('замок записи хранилища занят (busy) — отложить запуск', async () => {
        const { service } = setup(history('2026-12-20'), [], {
            outcomes: { events: 'busy' },
        });
        await expect(
            service.check(DOMAIN, 1n, [TODAY], TODAY, NOW, RETRY),
        ).rejects.toBeInstanceOf(KpiSheetDeferredError);
    });

    it('идёт перечитка «Пересчитать» или из админки — отложить, дочитка не запускается', async () => {
        for (const kind of ['report', 'resync']) {
            const { service, topUps } = setup(history('2026-12-20'), [], {
                holder: {
                    kind,
                    startedAt: new Date('2026-12-21T07:59:00.000Z'),
                },
            });
            const error = await service
                .check(DOMAIN, 1n, ['2026-12-20'], TODAY, NOW, RETRY)
                .catch((e: unknown) => e);
            expect(error).toBeInstanceOf(KpiSheetDeferredError);
            expect((error as KpiSheetDeferredError).reason).toContain(
                'идёт 60 с',
            );
            expect(topUps.topUp).not.toHaveBeenCalled();
        }
        // Короткая дочитка под замком — не повод откладывать.
        const short = setup(history('2026-12-20'), [], {
            holder: { kind: 'topup', startedAt: NOW },
        });
        await expect(
            short.service.check(DOMAIN, 1n, ['2026-12-20'], TODAY, NOW, RETRY),
        ).resolves.toEqual(expect.objectContaining({ retry: null }));
    });

    it('дней нет — ничего не читается', async () => {
        const { service, topUps, syncs } = setup([], []);
        const result = await service.check(DOMAIN, 1n, [], TODAY, NOW, RETRY);
        expect(result.days.size).toBe(0);
        expect(result.retry).toBeNull();
        expect(topUps.topUp).not.toHaveBeenCalled();
        expect(syncs.listRange).not.toHaveBeenCalled();
    });
});
