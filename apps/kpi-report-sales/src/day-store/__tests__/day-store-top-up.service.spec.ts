import { Logger } from '@nestjs/common';
import type {
    KpiDaySyncState,
    KpiDayWriteResult,
    KpiEventFactInput,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_LOCK_KIND,
    DAY_STORE_LOCK_REPORT_WAIT,
    DAY_STORE_LOCK_WAIT,
} from '../constants/day-store.const';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../lib/day-store-sync.types';
import type { DayStoreLockHolder } from '../lib/day-store-lock-value.util';
import {
    UNKNOWN_APP_USER_ZONE,
    type DayStoreAppUserZone,
} from '../lib/day-store-top-up-margin.util';
import { DayStoreAppUserZoneStore } from '../services/day-store-app-user-zone.store';
import type { DayStoreTopUpProgress } from '../services/day-store-top-up-progress.store';
import { DayStoreTopUpService } from '../services/day-store-top-up.service';
import type {
    DayStorePortionHandler,
    DayStoreUpdatesQuery,
    DayStoreUpdatesRead,
} from '../use-cases/day-store-day.reader';
import { dayStorePortalModel } from './day-store.fixture';

const mockReadUpdates = jest.fn<
    Promise<DayStoreUpdatesRead>,
    [DayStoreUpdatesQuery, DayStorePortionHandler]
>();
jest.mock('../use-cases/day-store-day.reader', () => ({
    ...jest.requireActual<object>('../use-cases/day-store-day.reader'),
    DayStoreDayReader: jest.fn().mockImplementation(() => ({
        readUpdates: mockReadUpdates,
    })),
}));

/** april-garant — Москва: 14.12.2026 15:00 местного. */
const DOMAIN = 'april-garant.bitrix24.ru';
const NOW = new Date('2026-12-14T12:00:00Z');
const MINUTE = 60 * 1000;
/** Курсор по умолчанию: строка topup 30 минут назад. */
const CURSOR = new Date(NOW.getTime() - 30 * MINUTE);

const fact = (elementId: number, eventDay: string): KpiEventFactInput => ({
    elementId,
    eventAt: `${eventDay} 10:00:00`,
    eventDay,
    eventHour: 10,
    planAt: null,
    planDay: null,
    responsibleId: 7,
    eventType: 'call',
    eventAction: 'done',
    workStatus: null,
    resultStatus: null,
    noresultReason: null,
    failReason: null,
    clientType: null,
    tags: [],
    companyId: null,
    dealId: null,
    leadId: null,
    contactId: null,
});

const updatesRead = (complete = true): DayStoreUpdatesRead => ({
    total: 2,
    issues: { noType: 0, noAction: 0, noDate: 1, noId: 0 },
    portions: 1,
    complete,
    readMs: { added: 1200, modified: 45000 },
});

const attemptState = (
    source: KpiDaySyncState['source'],
    syncedAt: Date,
    attemptedAt: Date = syncedAt,
): KpiDaySyncState => ({
    day: '2026-12-14',
    source,
    status: source === 'topup' ? 'ok' : 'error',
    rowsCount: 0,
    syncedAt,
    attemptedAt,
    closedAt: null,
    error: null,
    checkResult: null,
    emptyReadMark: null,
});

const written = (changedDays: string[]): KpiDayWriteResult => ({
    inserted: 2,
    updated: 0,
    deleted: 0,
    unchanged: 1,
    duplicates: 0,
    changedDays,
});

interface SetupOptions {
    maxId?: number | null;
    attempts?: KpiDaySyncState[];
    cursor?: Date | null;
    earliest?: Date | null;
    progress?: DayStoreTopUpProgress | null;
    /** Пояс пользователя приложения; по умолчанию не известен (запас 6 ч). */
    zone?: DayStoreAppUserZone;
    /** Настоящее хранилище пояса (Redis в памяти) вместо заглушки. */
    realZones?: boolean;
}

/** Хранилище пояса пользователя приложения на Redis в памяти. */
const memoryZoneStore = (): DayStoreAppUserZoneStore => {
    const memory = new Map<string, string>();
    const client = {
        get: (key: string) => Promise.resolve(memory.get(key) ?? null),
        set: (key: string, value: string) => {
            memory.set(key, value);
            return Promise.resolve('OK');
        },
    };
    return new DayStoreAppUserZoneStore({ getClient: () => client } as never);
};

const setup = (options: SetupOptions = {}) => {
    const users = {
        getCurrent: jest.fn(() =>
            Promise.resolve({ result: { ID: '1', TIME_ZONE: '' } }),
        ),
    };
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                PortalModel: dayStorePortalModel(),
                bitrix: { api: {}, user: users },
            }),
        ),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const facts = {
        maxElementId: jest.fn(() =>
            Promise.resolve(options.maxId === undefined ? 500 : options.maxId),
        ),
        upsertFacts: jest.fn(() =>
            Promise.resolve(written(['2026-12-10', '2026-12-14'])),
        ),
        countDay: jest.fn((_portal: bigint, day: string) =>
            Promise.resolve(day === '2026-12-14' ? 42 : 7),
        ),
    };
    const syncs = {
        findDay: jest.fn((_portal: bigint, _day: string, source: string) =>
            Promise.resolve(
                (options.attempts ?? []).find(item => item.source === source) ??
                    null,
            ),
        ),
        latestSyncedAt: jest.fn(() =>
            Promise.resolve(
                options.cursor === undefined ? CURSOR : options.cursor,
            ),
        ),
        earliestSyncedAt: jest.fn(() =>
            Promise.resolve(
                options.earliest === undefined
                    ? new Date('2026-11-01T00:00:00Z')
                    : options.earliest,
            ),
        ),
        upsertDay: jest.fn(() => Promise.resolve()),
        setRowsCount: jest.fn(() => Promise.resolve()),
    };
    const locks = {
        acquire: jest.fn(() => Promise.resolve({ key: 'k', token: 't' })),
        release: jest.fn(() => Promise.resolve()),
        holder: jest.fn(
            (): Promise<DayStoreLockHolder | null> => Promise.resolve(null),
        ),
    };
    const sync = {
        syncDay: jest.fn(
            (): Promise<DayStoreDayResult> =>
                Promise.resolve({
                    day: '2026-12-14',
                    outcome: DAY_STORE_SYNC_OUTCOME.ok,
                    rows: 40,
                }),
        ),
    };
    const progress = {
        resume: jest.fn(() => Promise.resolve(options.progress ?? null)),
        set: jest.fn(() => Promise.resolve()),
        clear: jest.fn(() => Promise.resolve(true)),
    };
    const zones = {
        zoneOf: jest.fn(() =>
            Promise.resolve(options.zone ?? UNKNOWN_APP_USER_ZONE),
        ),
    };
    const service = new DayStoreTopUpService(
        pbx as never,
        portals as never,
        facts as never,
        syncs as never,
        locks as never,
        sync as never,
        progress as never,
        (options.realZones ? memoryZoneStore() : zones) as never,
    );
    return { service, facts, syncs, locks, sync, progress, zones, users };
};

const now = (): Date => NOW;
const sources = (calls: unknown[][]): unknown[] => calls.map(call => call[2]);

describe('DayStoreTopUpService', () => {
    beforeEach(() => mockReadUpdates.mockReset());

    it('курсор — строки topup: правки от курсора минус 6 ч в МЕСТНОМ времени, окно с начала', async () => {
        const { service, syncs, locks } = setup();
        mockReadUpdates.mockResolvedValue(updatesRead());
        await service.topUp(DOMAIN, { now });

        expect(syncs.latestSyncedAt).toHaveBeenCalledWith(1n, 'topup');
        expect(locks.acquire).toHaveBeenCalledWith(
            DOMAIN,
            DAY_STORE_LOCK_KIND.topUp,
            DAY_STORE_LOCK_WAIT,
        );
        // Курсор 11:30Z − 6 ч = 05:30Z = 08:30 по Москве.
        expect(mockReadUpdates.mock.calls[0][0]).toEqual({
            afterId: 500,
            modifiedSinceLocal: '14.12.2026 08:30:00',
            modifiedStartAfter: 0,
        });
    });

    it('первый курсор — начало самой ранней полной загрузки портала, а не полная загрузка сегодня', async () => {
        const { service, sync, syncs } = setup({ cursor: null });
        mockReadUpdates.mockResolvedValue(updatesRead());
        await service.topUp(DOMAIN, { now });
        expect(syncs.earliestSyncedAt).toHaveBeenCalledWith(1n, 'events');
        expect(sync.syncDay).not.toHaveBeenCalled();
        // 01.11 00:00Z − 6 ч = 31.10 18:00Z = 21:00 по Москве.
        expect(mockReadUpdates.mock.calls[0][0].modifiedSinceLocal).toBe(
            '31.10.2026 21:00:00',
        );
    });

    it('полных загрузок нет — полная загрузка сегодня, её начало — курсор', async () => {
        const { service, sync, syncs } = setup({
            cursor: null,
            earliest: null,
        });
        const result = await service.topUp(DOMAIN, { now });
        expect(sync.syncDay).toHaveBeenCalledWith(DOMAIN, '2026-12-14', {
            now,
            noLockWait: false,
        });
        expect(mockReadUpdates).not.toHaveBeenCalled();
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            1n,
            '2026-12-14',
            'topup',
            {
                status: 'ok',
                rowsCount: 40,
                syncedAt: NOW,
                error: null,
            },
        );
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.fullLoad);
    });

    it.each([
        DAY_STORE_SYNC_OUTCOME.locked,
        DAY_STORE_SYNC_OUTCOME.throttled,
        DAY_STORE_SYNC_OUTCOME.error,
    ])(
        'первая инициализация не удалась (%s) — сбой: строка topup_error, курсора нет',
        async outcome => {
            const { service, sync, syncs } = setup({
                cursor: null,
                earliest: null,
            });
            sync.syncDay.mockResolvedValue({
                day: '2026-12-14',
                outcome,
                rows: 0,
            });
            const result = await service.topUp(DOMAIN, { now });
            expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.error);
            expect(result.message).toContain('первый курсор');
            expect(sources(syncs.upsertDay.mock.calls)).toEqual([
                'topup_error',
            ]);
        },
    );

    it('курсор и последний id читаются ПОСЛЕ взятия замка', async () => {
        const { service, syncs, facts, locks } = setup();
        mockReadUpdates.mockResolvedValue(updatesRead());
        await service.topUp(DOMAIN, { now });
        const lockAt = locks.acquire.mock.invocationCallOrder[0];
        expect(
            syncs.latestSyncedAt.mock.invocationCallOrder[0],
        ).toBeGreaterThan(lockAt);
        expect(facts.maxElementId.mock.invocationCallOrder[0]).toBeGreaterThan(
            lockAt,
        );
    });

    it('момент попытки — после ожидания замка, а не до него', async () => {
        const { service, locks, syncs } = setup();
        let clock = NOW;
        const later = new Date(NOW.getTime() + 5 * MINUTE);
        locks.acquire.mockImplementation(() => {
            clock = later;
            return Promise.resolve(null as never);
        });
        await service.topUp(DOMAIN, { now: () => clock });
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            1n,
            '2026-12-14',
            'topup_error',
            expect.objectContaining({ syncedAt: later }),
        );
    });

    it('окно на несколько запусков: позиция прошлого запуска того же курсора; окно закрыто — topup с началом ПЕРВОГО запуска', async () => {
        const saved = {
            cursor: CURSOR.toISOString(),
            windowFrom: '2026-12-13T21:00:00.000Z',
            windowStartedAt: '2026-12-14T10:00:00.000Z',
            lastId: 777,
        };
        const { service, progress, syncs } = setup({ progress: saved });
        mockReadUpdates.mockImplementation(async (_query, onPortion) => {
            await onPortion([fact(800, '2026-12-14')], {
                part: 'modified',
                lastId: 800,
            });
            return updatesRead();
        });
        await service.topUp(DOMAIN, { now });
        expect(progress.resume).toHaveBeenCalledWith(DOMAIN, CURSOR);
        expect(mockReadUpdates.mock.calls[0][0]).toEqual(
            expect.objectContaining({
                modifiedSinceLocal: '14.12.2026 00:00:00',
                modifiedStartAfter: 777,
            }),
        );
        expect(progress.set).toHaveBeenCalledWith(DOMAIN, {
            ...saved,
            lastId: 800,
            zone: 'unknown',
        });
        // Дочитано целиком — позиция снята, курсор — начало первого запуска окна.
        expect(progress.clear).toHaveBeenCalledWith(DOMAIN);
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            1n,
            '2026-12-14',
            'topup',
            {
                status: 'ok',
                rowsCount: 2,
                syncedAt: new Date('2026-12-14T10:00:00.000Z'),
                attemptedAt: NOW,
                error: null,
            },
        );
    });

    it('новое окно: в позиции курсор, начало окна и начало этого запуска', async () => {
        const { service, progress } = setup();
        mockReadUpdates.mockImplementation(async (_query, onPortion) => {
            await onPortion([fact(900, '2026-12-14')], {
                part: 'modified',
                lastId: 900,
            });
            return updatesRead(false);
        });
        await service.topUp(DOMAIN, { now });
        expect(progress.set).toHaveBeenCalledWith(DOMAIN, {
            cursor: CURSOR.toISOString(),
            windowFrom: new Date(
                CURSOR.getTime() - 6 * 60 * MINUTE,
            ).toISOString(),
            windowStartedAt: NOW.toISOString(),
            lastId: 900,
            zone: 'unknown',
        });
    });

    describe('запас окна правок по поясу пользователя приложения', () => {
        const spyLogger = (level: 'log' | 'warn') =>
            jest
                .spyOn(Logger.prototype, level)
                .mockImplementation(() => undefined);
        type LoggerSpy = ReturnType<typeof spyLogger>;
        const logLine = (log: LoggerSpy): string =>
            log.mock.calls
                .map(call => String(call[0]))
                .find(text => text.includes('дочитка: после id 500')) ?? '';

        let log: LoggerSpy;
        let warn: LoggerSpy;
        beforeEach(() => {
            log = spyLogger('log');
            warn = spyLogger('warn');
        });
        afterEach(() => {
            log.mockRestore();
            warn.mockRestore();
        });

        it('пустой TIME_ZONE (пояс не задан) — пояс портала, 15 минут', async () => {
            const { service, zones, users } = setup({
                zone: { zone: 'unset' },
            });
            mockReadUpdates.mockResolvedValue(updatesRead());
            await service.topUp(DOMAIN, { now });
            expect(zones.zoneOf).toHaveBeenCalledWith(DOMAIN, users);
            // 11:30Z − 15 мин = 11:15Z = 14:15 по Москве.
            expect(mockReadUpdates.mock.calls[0][0].modifiedSinceLocal).toBe(
                '14.12.2026 14:15:00',
            );
            expect(logLine(log)).toContain(
                'запас окна 15 мин (пояс: не задан — пояс портала)',
            );
        });

        it('личный пояс, равный поясу портала, — 15 минут: курсор 11:30Z − 15 мин = 14:15 по Москве', async () => {
            const { service } = setup({
                zone: { zone: 'user', timeZone: 'Europe/Moscow' },
            });
            mockReadUpdates.mockResolvedValue(updatesRead());
            await service.topUp(DOMAIN, { now });
            expect(mockReadUpdates.mock.calls[0][0].modifiedSinceLocal).toBe(
                '14.12.2026 14:15:00',
            );
            expect(logLine(log)).toContain(
                'правки с 2026-12-14T11:15:00.000Z — ',
            );
            expect(logLine(log)).toContain(
                'запас окна 15 мин (пояс: пользователь)',
            );
        });

        it('личный пояс +2 ч к поясу портала — 2 ч 15 мин; пояс — в позиции окна', async () => {
            const { service, progress } = setup({
                zone: { zone: 'user', timeZone: 'Asia/Yekaterinburg' },
            });
            mockReadUpdates.mockImplementation(async (_query, onPortion) => {
                await onPortion([fact(900, '2026-12-14')], {
                    part: 'modified',
                    lastId: 900,
                });
                return updatesRead();
            });
            await service.topUp(DOMAIN, { now });
            // 11:30Z − 2 ч 15 мин = 09:15Z = 12:15 по Москве.
            expect(mockReadUpdates.mock.calls[0][0].modifiedSinceLocal).toBe(
                '14.12.2026 12:15:00',
            );
            expect(progress.set).toHaveBeenCalledWith(
                DOMAIN,
                expect.objectContaining({
                    windowFrom: '2026-12-14T09:15:00.000Z',
                    zone: 'user',
                }),
            );
            expect(logLine(log)).toContain(
                'запас окна 135 мин (пояс: пользователь)',
            );
        });

        it('разница поясов — на момент запроса, а не курсора: Берлин летом −1 ч, сейчас −2 ч', async () => {
            // Курсор 20.10 (Берлин +2 ч), запрос 14.12 (Берлин +1 ч), портал — Москва +3 ч.
            const { service } = setup({
                cursor: new Date('2026-10-20T00:00:00Z'),
                zone: { zone: 'user', timeZone: 'Europe/Berlin' },
            });
            mockReadUpdates.mockResolvedValue(updatesRead());
            await service.topUp(DOMAIN, { now });
            // 20.10 00:00Z − 2 ч 15 мин = 19.10 21:45Z = 20.10 00:45 по Москве.
            expect(mockReadUpdates.mock.calls[0][0].modifiedSinceLocal).toBe(
                '20.10.2026 00:45:00',
            );
            expect(logLine(log)).toContain(
                'запас окна 135 мин (пояс: пользователь)',
            );
        });

        it('неизвестное имя пояса — 6 часов, «пояс: не известен»', async () => {
            const { service, users } = setup({ realZones: true });
            users.getCurrent.mockResolvedValue({
                result: { ID: '1', TIME_ZONE: 'Mars/Olympus' },
            });
            mockReadUpdates.mockResolvedValue(updatesRead());
            await service.topUp(DOMAIN, { now });
            expect(mockReadUpdates.mock.calls[0][0].modifiedSinceLocal).toBe(
                '14.12.2026 08:30:00',
            );
            expect(logLine(log)).toContain(
                'запас окна 360 мин (пояс: не известен)',
            );
        });

        it('сбой user.current — прежние 6 часов, «пояс: не известен»', async () => {
            const { service, users } = setup({ realZones: true });
            users.getCurrent.mockRejectedValue(new Error('insufficient_scope'));
            mockReadUpdates.mockResolvedValue(updatesRead());
            await service.topUp(DOMAIN, { now });
            expect(users.getCurrent).toHaveBeenCalledTimes(1);
            expect(mockReadUpdates.mock.calls[0][0].modifiedSinceLocal).toBe(
                '14.12.2026 08:30:00',
            );
            expect(logLine(log)).toContain(
                'запас окна 360 мин (пояс: не известен)',
            );
        });

        it('хранилище пояса упало целиком — тоже 6 часов, дочитка идёт', async () => {
            const { service, zones } = setup();
            zones.zoneOf.mockRejectedValue(new Error('redis'));
            mockReadUpdates.mockResolvedValue(updatesRead());
            const result = await service.topUp(DOMAIN, { now });
            expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.ok);
            expect(mockReadUpdates.mock.calls[0][0].modifiedSinceLocal).toBe(
                '14.12.2026 08:30:00',
            );
        });

        it('настоящий кэш: личный пояс портала — 15 минут, user.current один раз на два окна', async () => {
            const { service, users, syncs } = setup({ realZones: true });
            users.getCurrent.mockResolvedValue({
                result: { ID: '1', TIME_ZONE: 'Europe/Moscow' },
            });
            mockReadUpdates.mockResolvedValue(updatesRead());
            await service.topUp(DOMAIN, { now });
            // Следующий запуск — через 10 минут, курсор — начало первого.
            syncs.latestSyncedAt.mockResolvedValue(NOW);
            const later = new Date(NOW.getTime() + 10 * MINUTE);
            await service.topUp(DOMAIN, { now: () => later });
            expect(users.getCurrent).toHaveBeenCalledTimes(1);
            expect(
                mockReadUpdates.mock.calls.map(
                    call => call[0].modifiedSinceLocal,
                ),
            ).toEqual(['14.12.2026 14:15:00', '14.12.2026 14:45:00']);
        });

        it('настоящий кэш: пустой TIME_ZONE — 15 минут оба раза, user.current один раз', async () => {
            const { service, users, syncs } = setup({ realZones: true });
            mockReadUpdates.mockResolvedValue(updatesRead());
            await service.topUp(DOMAIN, { now });
            syncs.latestSyncedAt.mockResolvedValue(NOW);
            const later = new Date(NOW.getTime() + 10 * MINUTE);
            await service.topUp(DOMAIN, { now: () => later });
            expect(users.getCurrent).toHaveBeenCalledTimes(1);
            expect(
                mockReadUpdates.mock.calls.map(
                    call => call[0].modifiedSinceLocal,
                ),
            ).toEqual(['14.12.2026 14:15:00', '14.12.2026 14:45:00']);
        });

        it('продолжение окна — пояс не спрашиваем; позиция до 16.12 — 360 мин, «не известен»', async () => {
            const saved = {
                cursor: CURSOR.toISOString(),
                windowFrom: new Date(
                    CURSOR.getTime() - 6 * 60 * MINUTE,
                ).toISOString(),
                windowStartedAt: '2026-12-14T11:40:00.000Z',
                lastId: 777,
            };
            const { service, zones } = setup({
                progress: saved,
                zone: { zone: 'user', timeZone: 'Europe/Moscow' },
            });
            mockReadUpdates.mockResolvedValue(updatesRead());
            await service.topUp(DOMAIN, { now });
            expect(zones.zoneOf).not.toHaveBeenCalled();
            expect(mockReadUpdates.mock.calls[0][0].modifiedSinceLocal).toBe(
                '14.12.2026 08:30:00',
            );
            expect(logLine(log)).toContain(
                'запас окна 360 мин (пояс: не известен)',
            );
        });

        it('продолжение окна с поясом в позиции — тот же запас и пояс в строке', async () => {
            const saved: DayStoreTopUpProgress = {
                cursor: CURSOR.toISOString(),
                windowFrom: new Date(
                    CURSOR.getTime() - 15 * MINUTE,
                ).toISOString(),
                windowStartedAt: '2026-12-14T11:40:00.000Z',
                lastId: 777,
                zone: 'user',
            };
            const { service } = setup({ progress: saved });
            mockReadUpdates.mockResolvedValue(updatesRead());
            await service.topUp(DOMAIN, { now });
            expect(logLine(log)).toContain(
                'запас окна 15 мин (пояс: пользователь)',
            );
        });
    });

    it('позиция не снялась — курсор не двигается: только topup_error, итог partial', async () => {
        const { service, progress, syncs } = setup();
        progress.clear.mockResolvedValue(false);
        mockReadUpdates.mockResolvedValue(updatesRead());
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.partial);
        expect(sources(syncs.upsertDay.mock.calls)).toEqual(['topup_error']);
    });

    it('полные загрузки есть, записей портала нет — от самой ранней загрузки, без части новых элементов', async () => {
        const { service, sync } = setup({ cursor: null, maxId: null });
        mockReadUpdates.mockResolvedValue(updatesRead());
        const result = await service.topUp(DOMAIN, { now });
        expect(sync.syncDay).not.toHaveBeenCalled();
        expect(mockReadUpdates.mock.calls[0][0]).toEqual({
            afterId: null,
            modifiedSinceLocal: '31.10.2026 21:00:00',
            modifiedStartAfter: 0,
        });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.ok);
    });

    it('сбой посреди порции — число строк дней зафиксированных кусков всё равно пересчитано', async () => {
        const { service, facts, syncs } = setup();
        facts.upsertFacts
            .mockResolvedValueOnce(written(['2026-12-10']))
            .mockRejectedValueOnce(new Error('транзакция упала'));
        const portion = Array.from({ length: 1_500 }, (_, index) =>
            fact(1_000 + index, '2026-12-10'),
        );
        mockReadUpdates.mockImplementation(async (_query, onPortion) => {
            await onPortion(portion, { part: 'added', lastId: 2_499 });
            return updatesRead();
        });
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.error);
        expect(syncs.setRowsCount).toHaveBeenCalledWith(
            1n,
            '2026-12-10',
            'events',
            7,
        );
        expect(sources(syncs.upsertDay.mock.calls)).toEqual(['topup_error']);
    });

    it('порция пишется транзакциями до 1000 строк; новые записи позицию правок не двигают', async () => {
        const { service, facts, progress } = setup();
        const portion = Array.from({ length: 2_500 }, (_, index) =>
            fact(1_000 + index, '2026-12-14'),
        );
        mockReadUpdates.mockImplementation(async (_query, onPortion) => {
            await onPortion(portion, { part: 'added', lastId: 3_499 });
            return updatesRead();
        });
        await service.topUp(DOMAIN, { now });
        expect(facts.upsertFacts).toHaveBeenCalledTimes(3);
        expect(progress.set).not.toHaveBeenCalled();
    });

    it('дочитано: курсор — начало дочитки (строка topup), дни задним числом пересчитаны', async () => {
        const { service, syncs } = setup();
        mockReadUpdates.mockImplementation(async (_query, onPortion) => {
            await onPortion(
                [fact(101, '2026-12-14'), fact(102, '2026-12-10')],
                {
                    part: 'added',
                    lastId: 102,
                },
            );
            return updatesRead();
        });
        const result = await service.topUp(DOMAIN, { now });
        expect(syncs.setRowsCount).toHaveBeenCalledWith(
            1n,
            '2026-12-10',
            'events',
            7,
        );
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            1n,
            '2026-12-14',
            'topup',
            {
                status: 'ok',
                rowsCount: 2,
                syncedAt: NOW,
                attemptedAt: NOW,
                error: null,
            },
        );
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.ok);
    });

    it('строка дочитки — с временем шагов: подготовка, «после id», «правки с», запись (мс)', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { service } = setup();
        mockReadUpdates.mockImplementation(async (_query, onPortion) => {
            await onPortion([fact(101, '2026-12-14')], {
                part: 'added',
                lastId: 101,
            });
            return updatesRead();
        });
        await service.topUp(DOMAIN, { now });
        const line = log.mock.calls
            .map(call => String(call[0]))
            .find(text => text.includes('дочитка: после id 500'));
        expect(line).toMatch(
            /время: подготовка \d+ мс, после id 1200 мс, правки с 45000 мс, запись \d+ мс$/,
        );
        log.mockRestore();
    });

    it('порции кончились — позиция остаётся, курсор не двигается: только topup_error, итог partial', async () => {
        const { service, syncs, progress } = setup();
        mockReadUpdates.mockResolvedValue(updatesRead(false));
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.partial);
        expect(progress.clear).not.toHaveBeenCalled();
        expect(sources(syncs.upsertDay.mock.calls)).toEqual(['topup_error']);
    });

    it('сбой чтения — строка topup_error, удачная строка topup не затирается', async () => {
        const { service, syncs, locks } = setup();
        mockReadUpdates.mockRejectedValue(new Error('обрыв'));
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.error);
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            1n,
            '2026-12-14',
            'topup_error',
            expect.objectContaining({ status: 'error', error: 'обрыв' }),
        );
        expect(sources(syncs.upsertDay.mock.calls)).not.toContain('topup');
        expect(locks.release).toHaveBeenCalled();
    });

    it('путь отчёта: замок занят — «идёт загрузка», без строки ошибки; ждём только соседнюю дочитку', async () => {
        const { service, locks, syncs } = setup();
        locks.acquire.mockResolvedValue(null as never);
        const result = await service.topUp(DOMAIN, { now, noLockWait: true });
        expect(locks.acquire).toHaveBeenCalledWith(
            DOMAIN,
            DAY_STORE_LOCK_KIND.topUp,
            DAY_STORE_LOCK_REPORT_WAIT,
        );
        expect(DAY_STORE_LOCK_REPORT_WAIT).toEqual({
            waitMs: 15_000,
            pollMs: 500,
            whileHeldBy: ['topup', 'calls_topup'],
        });
        expect(result).toEqual({
            day: '2026-12-14',
            outcome: DAY_STORE_SYNC_OUTCOME.busy,
            rows: 0,
            message: 'идёт загрузка',
        });
        expect(syncs.upsertDay).not.toHaveBeenCalled();
    });

    it('путь отчёта: замок держит долгая работа — в причине кто и сколько уже идёт', async () => {
        const { service, locks } = setup();
        locks.acquire.mockResolvedValue(null as never);
        locks.holder.mockResolvedValue({
            kind: DAY_STORE_LOCK_KIND.backfill,
            startedAt: new Date(NOW.getTime() - 42_000),
        });
        const result = await service.topUp(DOMAIN, { now, noLockWait: true });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.busy);
        expect(result.message).toBe(
            'идёт загрузка (загрузка истории, идёт 42 с)',
        );
    });

    it('путь отчёта: пока ждали замок, соседняя дочитка того же источника уже прошла — второй раз не читаем', async () => {
        const { service, syncs, facts, locks } = setup();
        const neighbour = attemptState('topup', NOW);
        // До замка попытки не было, после ожидания — есть (соседка записала).
        syncs.findDay
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null)
            .mockResolvedValue(neighbour);
        const result = await service.topUp(DOMAIN, { now, noLockWait: true });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.throttled);
        expect(facts.maxElementId).not.toHaveBeenCalled();
        expect(mockReadUpdates).not.toHaveBeenCalled();
        expect(locks.release).toHaveBeenCalled();
        expect(syncs.upsertDay).not.toHaveBeenCalled();
    });

    it('фоновая дочитка после замка попытку повторно не проверяет (как раньше)', async () => {
        const { service, syncs } = setup();
        mockReadUpdates.mockResolvedValue(updatesRead());
        await service.topUp(DOMAIN, { now });
        expect(syncs.findDay).toHaveBeenCalledTimes(2);
    });

    it('путь отчёта: первая загрузка дня упёрлась в занятый замок — «идёт загрузка», без строки ошибки', async () => {
        const { service, sync, syncs } = setup({
            cursor: null,
            earliest: null,
        });
        sync.syncDay.mockResolvedValue({
            day: '2026-12-14',
            outcome: DAY_STORE_SYNC_OUTCOME.busy,
            rows: 0,
        });
        const result = await service.topUp(DOMAIN, { now, noLockWait: true });
        expect(sync.syncDay).toHaveBeenCalledWith(DOMAIN, '2026-12-14', {
            now,
            noLockWait: true,
        });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.busy);
        expect(syncs.upsertDay).not.toHaveBeenCalled();
    });

    it('замок занят дольше ожидания — ошибка в topup_error', async () => {
        const { service, locks, syncs } = setup();
        locks.acquire.mockResolvedValue(null as never);
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.error);
        expect(sources(syncs.upsertDay.mock.calls)).toEqual(['topup_error']);
    });

    it('попытка меньше 5 минут назад (в т. ч. неудачная) — Битрикс не трогаем', async () => {
        const { service, facts } = setup({
            attempts: [
                attemptState(
                    'topup_error',
                    new Date(NOW.getTime() - 2 * MINUTE),
                ),
            ],
        });
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.throttled);
        expect(facts.maxElementId).not.toHaveBeenCalled();
    });

    it('троттлинг — по моменту попытки, а не по курсору: окно закрыто 2 минуты назад с курсором часовой давности', async () => {
        const { service, facts } = setup({
            attempts: [
                attemptState(
                    'topup',
                    new Date(NOW.getTime() - 60 * MINUTE),
                    new Date(NOW.getTime() - 2 * MINUTE),
                ),
            ],
        });
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.throttled);
        expect(facts.maxElementId).not.toHaveBeenCalled();
    });

    it('повтор дочитки без изменений — число строк дней не пересчитывается', async () => {
        const { service, facts, syncs } = setup();
        facts.upsertFacts.mockResolvedValue({
            inserted: 0,
            updated: 0,
            deleted: 0,
            unchanged: 3,
            duplicates: 0,
            changedDays: [],
        });
        mockReadUpdates.mockImplementation(async (_query, onPortion) => {
            await onPortion([fact(101, '2026-12-14')], {
                part: 'added',
                lastId: 101,
            });
            return updatesRead();
        });
        const result = await service.topUp(DOMAIN, { now });
        expect(result.rows).toBe(0);
        expect(syncs.setRowsCount).not.toHaveBeenCalled();
    });

    it('лимит времени Битрикса (OPERATION_TIME_LIMIT) — «повторить позже»: topup_error с warn, без тревоги', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
        const { service, syncs } = setup();
        mockReadUpdates.mockRejectedValue(
            Object.assign(new Error('Request failed'), {
                response: {
                    status: 503,
                    data: { error: 'OPERATION_TIME_LIMIT' },
                },
            }),
        );
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.deferred);
        expect(sources(syncs.upsertDay.mock.calls)).toEqual(['topup_error']);
        expect(error).not.toHaveBeenCalled();
        warn.mockRestore();
        error.mockRestore();
    });
});
