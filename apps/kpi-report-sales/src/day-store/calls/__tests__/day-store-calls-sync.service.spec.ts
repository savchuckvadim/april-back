import { Logger } from '@nestjs/common';
import {
    emptyKpiCallCounts,
    type KpiCallHourInput,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_LOCK_KIND,
    DAY_STORE_LOCK_REPORT_WAIT,
    DAY_STORE_LOCK_WAIT,
} from '../../constants/day-store.const';
import { DAY_STORE_SYNC_OUTCOME } from '../../lib/day-store-sync.types';
import type { CallRollup } from '../lib/call-hour-rollup.util';
import { DayStoreCallsSyncService } from '../services/day-store-calls-sync.service';

const mockReadDay = jest.fn<Promise<CallRollup>, [string]>();
jest.mock('../use-cases/day-store-calls.reader', () => ({
    DayStoreCallsReader: jest.fn().mockImplementation(() => ({
        readDay: mockReadDay,
    })),
}));

/** gsirk — Иркутск: 14.12.2026 12:00 местного. */
const DOMAIN = 'gsirk.bitrix24.ru';
const NOW = new Date('2026-12-14T04:00:00Z');
const now = (): Date => NOW;
const options = { now, pauseMs: 0 };

const hour = (
    day: string,
    value: number,
    callsAll: number,
): KpiCallHourInput => ({
    day,
    hour: value,
    userId: 7,
    ...emptyKpiCallCounts(),
    callsAll,
});

const rollup = (rows: KpiCallHourInput[]): CallRollup => ({
    rows,
    withoutUser: 0,
    withoutDate: 0,
});

const state = (overrides: Partial<KpiDaySyncState>): KpiDaySyncState => ({
    day: '2026-12-10',
    source: 'calls',
    status: 'ok',
    rowsCount: 5,
    syncedAt: null,
    attemptedAt: null,
    closedAt: null,
    error: null,
    checkResult: null,
    emptyReadMark: null,
    ...overrides,
});

const setup = (stored = 0, unavailable = false) => {
    const pbx = {
        init: jest.fn(() => Promise.resolve({ bitrix: { api: {} } })),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const calls = {
        replaceDay: jest.fn(() => Promise.resolve(1)),
        countDayCalls: jest.fn(() => Promise.resolve(stored)),
    };
    const syncs = {
        findDay: jest.fn(
            (): Promise<KpiDaySyncState | null> => Promise.resolve(null),
        ),
        upsertDay: jest.fn(() => Promise.resolve()),
        setEmptyReadMark: jest.fn(() => Promise.resolve()),
        setRowsCount: jest.fn(() => Promise.resolve()),
    };
    const locks = {
        acquire: jest.fn(() => Promise.resolve({ key: 'k', token: 't' })),
        release: jest.fn(() => Promise.resolve()),
    };
    const availability = {
        skipped: jest.fn(() => Promise.resolve(unavailable)),
        noteResults: jest.fn(() => Promise.resolve()),
    };
    const service = new DayStoreCallsSyncService(
        pbx as never,
        portals as never,
        calls as never,
        syncs as never,
        locks as never,
        availability as never,
    );
    return { service, pbx, calls, syncs, locks, availability };
};

describe('DayStoreCallsSyncService', () => {
    beforeEach(() => mockReadDay.mockReset());

    it('прошлый день: замена строк дня, число строк — звонков за день, день старше вчерашнего закрывается', async () => {
        const { service, calls, syncs, locks } = setup();
        mockReadDay.mockResolvedValue(
            rollup([hour('2026-12-10', 9, 3), hour('2026-12-10', 10, 2)]),
        );
        const result = await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(locks.acquire).toHaveBeenCalledWith(
            DOMAIN,
            DAY_STORE_LOCK_KIND.dayLoad,
            DAY_STORE_LOCK_WAIT,
        );
        expect(calls.replaceDay).toHaveBeenCalledWith(
            1n,
            '2026-12-10',
            expect.any(Array),
            NOW,
        );
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            1n,
            '2026-12-10',
            'calls',
            {
                status: 'ok',
                rowsCount: 5,
                syncedAt: NOW,
                closedAt: NOW,
                error: null,
            },
        );
        expect(result).toEqual({ day: '2026-12-10', outcome: 'ok', rows: 5 });
        expect(locks.release).toHaveBeenCalled();
    });

    it('сегодня загружали меньше 5 минут назад (по моменту попытки) — не читает', async () => {
        const { service, syncs } = setup();
        syncs.findDay.mockResolvedValue(
            state({
                day: '2026-12-14',
                attemptedAt: new Date(NOW.getTime() - 60_000),
            }),
        );
        const result = await service.syncDay(DOMAIN, '2026-12-14', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.throttled);
        expect(mockReadDay).not.toHaveBeenCalled();
    });

    it('история: закрытый загруженный день пропускается; будущий день не читается', async () => {
        const { service, syncs } = setup();
        syncs.findDay.mockResolvedValue(state({ closedAt: NOW }));
        const [closed, future] = await service.syncDays(
            DOMAIN,
            ['2026-12-10', '2026-12-15'],
            { ...options, skipClosed: true },
        );
        expect(closed.outcome).toBe(DAY_STORE_SYNC_OUTCOME.skippedClosed);
        expect(future.outcome).toBe(DAY_STORE_SYNC_OUTCOME.future);
        expect(mockReadDay).not.toHaveBeenCalled();
    });

    it('замок занят дольше ожидания — locked, чтения нет', async () => {
        const { service, locks } = setup();
        locks.acquire.mockResolvedValue(null as never);
        const result = await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.locked);
        expect(mockReadDay).not.toHaveBeenCalled();
    });

    it('звонки пропали при лежащих — ошибка дня без замены, отметка срабатывания; с force — заменяет', async () => {
        const { service, calls, syncs } = setup(12);
        mockReadDay.mockResolvedValue(rollup([]));
        const result = await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.error);
        expect(calls.replaceDay).not.toHaveBeenCalled();
        expect(syncs.setEmptyReadMark).toHaveBeenCalledWith(
            1n,
            '2026-12-10',
            'calls',
            {
                stored: 12,
                read: 0,
                at: NOW.toISOString(),
            },
        );
        const forced = await service.syncDay(DOMAIN, '2026-12-10', {
            ...options,
            force: true,
        });
        expect(forced.outcome).toBe(DAY_STORE_SYNC_OUTCOME.ok);
        expect(calls.replaceDay).toHaveBeenCalledTimes(1);
    });

    it('строка состояния не записалась после замены — число звонков дня всё равно по лежащим строкам', async () => {
        const { service, calls, syncs } = setup();
        mockReadDay.mockResolvedValue(rollup([hour('2026-12-10', 9, 4)]));
        calls.countDayCalls.mockResolvedValue(4);
        syncs.upsertDay
            .mockRejectedValueOnce(new Error('база недоступна'))
            .mockResolvedValue(undefined);
        const result = await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.error);
        expect(syncs.setRowsCount).toHaveBeenCalledWith(
            1n,
            '2026-12-10',
            'calls',
            4,
        );
    });

    it('сбой чтения — ошибка в строку дня, замок снят, Битрикс инициализируется один раз на вызов', async () => {
        const { service, pbx, syncs, locks } = setup();
        mockReadDay
            .mockRejectedValueOnce(new Error('страница потеряна'))
            .mockResolvedValueOnce(rollup([hour('2026-12-11', 9, 1)]));
        const results = await service.syncDays(
            DOMAIN,
            ['2026-12-10', '2026-12-11'],
            options,
        );
        expect(results.map(item => item.outcome)).toEqual(['error', 'ok']);
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            1n,
            '2026-12-10',
            'calls',
            expect.objectContaining({
                status: 'error',
                error: 'страница потеряна',
            }),
        );
        expect(pbx.init).toHaveBeenCalledTimes(1);
        expect(locks.release).toHaveBeenCalledTimes(2);
    });

    it('закрытый день читается со строгой сверкой total, сегодняшний — нет', async () => {
        const { service } = setup();
        mockReadDay.mockResolvedValue(rollup([]));
        await service.syncDays(DOMAIN, ['2026-12-10', '2026-12-14'], options);
        expect(mockReadDay.mock.calls).toEqual([
            ['2026-12-10', true],
            ['2026-12-14', false],
        ]);
    });

    it('лимит времени Битрикса (OPERATION_TIME_LIMIT) — «повторить позже»: строку дня не трогаем, остальные дни не читаем, без тревоги', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { service, syncs } = setup();
        mockReadDay.mockRejectedValueOnce(
            Object.assign(new Error('Request failed with status code 503'), {
                response: {
                    status: 503,
                    data: { error: 'OPERATION_TIME_LIMIT' },
                },
            }),
        );
        const results = await service.syncDays(
            DOMAIN,
            ['2026-12-10', '2026-12-11'],
            options,
        );
        expect(results.map(item => item.outcome)).toEqual([
            'deferred',
            'deferred',
        ]);
        expect(syncs.upsertDay).not.toHaveBeenCalled();
        expect(mockReadDay).toHaveBeenCalledTimes(1);
        warn.mockRestore();
    });

    it('нет прав на телефонию (ACCESS_DENIED) — «недоступно», остальные дни не читаются', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { service, syncs } = setup();
        mockReadDay.mockRejectedValueOnce(
            Object.assign(new Error('Request failed with status code 403'), {
                response: { status: 403, data: { error: 'ACCESS_DENIED' } },
            }),
        );
        const results = await service.syncDays(
            DOMAIN,
            ['2026-12-10', '2026-12-11'],
            options,
        );
        expect(results.map(item => item.outcome)).toEqual([
            'unavailable',
            'unavailable',
        ]);
        expect(syncs.upsertDay).not.toHaveBeenCalled();
        warn.mockRestore();
    });

    it('звонки вне дня (граница пояса) отбрасываются и пишутся в журнал', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { service, calls } = setup();
        mockReadDay.mockResolvedValue(
            rollup([hour('2026-12-10', 9, 3), hour('2026-12-11', 0, 2)]),
        );
        const result = await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(result.rows).toBe(3);
        const replaced = calls.replaceDay.mock.calls[0] as unknown[];
        expect((replaced[2] as KpiCallHourInput[]).map(row => row.day)).toEqual(
            ['2026-12-10'],
        );
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('вне дня (отброшено) 2'),
        );
        log.mockRestore();
    });

    it('сегодня загружен целиком — курсор дочитки звонков (calls_topup) на начало загрузки', async () => {
        const { service, syncs } = setup();
        mockReadDay.mockResolvedValue(rollup([hour('2026-12-14', 9, 4)]));
        await service.syncDay(DOMAIN, '2026-12-14', options);
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            1n,
            '2026-12-14',
            'calls_topup',
            { status: 'ok', rowsCount: 4, syncedAt: NOW, error: null },
        );
    });

    it('прошлый день курсор дочитки не трогает', async () => {
        const { service, syncs } = setup();
        mockReadDay.mockResolvedValue(rollup([hour('2026-12-10', 9, 3)]));
        await service.syncDay(DOMAIN, '2026-12-10', options);
        const sources = syncs.upsertDay.mock.calls.map(
            (call: unknown[]) => call[2],
        );
        expect(sources).toEqual(['calls']);
    });

    it('путь отчёта: замок занят — «идёт загрузка» без ожидания, строк не пишем', async () => {
        const { service, syncs, locks } = setup();
        locks.acquire.mockResolvedValue(null as never);
        const result = await service.syncDay(DOMAIN, '2026-12-14', {
            ...options,
            noLockWait: true,
        });
        expect(locks.acquire).toHaveBeenCalledWith(
            DOMAIN,
            DAY_STORE_LOCK_KIND.dayLoad,
            DAY_STORE_LOCK_REPORT_WAIT,
        );
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.busy);
        expect(mockReadDay).not.toHaveBeenCalled();
        expect(syncs.upsertDay).not.toHaveBeenCalled();
    });

    it('сбой записи курсора после удачной загрузки сегодня — warn, день загружен', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { service, syncs } = setup();
        syncs.upsertDay.mockImplementation((...args: unknown[]) =>
            args[2] === 'calls_topup'
                ? Promise.reject(new Error('база недоступна'))
                : Promise.resolve(),
        );
        mockReadDay.mockResolvedValue(rollup([hour('2026-12-14', 9, 4)]));
        const result = await service.syncDay(DOMAIN, '2026-12-14', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.ok);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'курсор дочитки не сдвинут — база недоступна',
            ),
        );
        const sources = syncs.upsertDay.mock.calls.map(
            (call: unknown[]) => call[2],
        );
        expect(sources).toEqual(['calls', 'calls_topup']);
        warn.mockRestore();
    });

    it('телефония недоступна порталу (отметка на сутки) — дни «недоступно», Битрикс не читается', async () => {
        const { service, pbx, locks } = setup(0, true);
        const results = await service.syncDays(
            DOMAIN,
            ['2026-12-10', '2026-12-11'],
            options,
        );
        expect(results.map(result => result.outcome)).toEqual([
            DAY_STORE_SYNC_OUTCOME.unavailable,
            DAY_STORE_SYNC_OUTCOME.unavailable,
        ]);
        expect(pbx.init).not.toHaveBeenCalled();
        expect(locks.acquire).not.toHaveBeenCalled();
    });

    it('итоги загрузки уходят в отметку «звонки недоступны»', async () => {
        const { service, availability } = setup();
        mockReadDay.mockResolvedValue(rollup([hour('2026-12-10', 9, 3)]));
        const results = await service.syncDays(DOMAIN, ['2026-12-10'], options);
        expect(availability.noteResults).toHaveBeenCalledWith(DOMAIN, results);
    });
});
