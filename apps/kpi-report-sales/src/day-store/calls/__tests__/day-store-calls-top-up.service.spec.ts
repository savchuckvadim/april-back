import { Logger } from '@nestjs/common';
import {
    emptyKpiCallCounts,
    type KpiCallHourInput,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../../lib/day-store-sync.types';
import type { DayStoreLockHolder } from '../../lib/day-store-lock-value.util';
import type { CallRollup } from '../lib/call-hour-rollup.util';
import { DayStoreCallsTopUpService } from '../services/day-store-calls-top-up.service';

const mockReadFromHour = jest.fn<Promise<CallRollup>, [string, number]>();
jest.mock('../use-cases/day-store-calls.reader', () => ({
    DayStoreCallsReader: jest.fn().mockImplementation(() => ({
        readFromHour: mockReadFromHour,
    })),
}));

/** april-garant — Москва: 14.12.2026 15:00 местного. */
const DOMAIN = 'april-garant.bitrix24.ru';
const NOW = new Date('2026-12-14T12:00:00Z');
const MINUTE = 60_000;
const now = (): Date => NOW;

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

const attempt = (
    source: KpiDaySyncState['source'],
    attemptedAt: Date,
): KpiDaySyncState => ({
    day: '2026-12-14',
    source,
    status: 'ok',
    rowsCount: 0,
    syncedAt: attemptedAt,
    attemptedAt,
    closedAt: null,
    error: null,
    checkResult: null,
    emptyReadMark: null,
});

interface SetupOptions {
    /** Отметка «звонки недоступны» стоит. */
    unavailable?: boolean;
    cursor?: Date | null;
    earliest?: Date | null;
    attempts?: KpiDaySyncState[];
}

const setup = (options: SetupOptions = {}) => {
    const order: string[] = [];
    const pbx = {
        init: jest.fn(() => Promise.resolve({ bitrix: { api: {} } })),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const calls = {
        replaceFromHour: jest.fn(() => Promise.resolve(['2026-12-14'])),
        countDayCalls: jest.fn(() => Promise.resolve(30)),
        hourCallTotals: jest.fn(() =>
            Promise.resolve(new Map<string, number>()),
        ),
    };
    const syncs = {
        findDay: jest.fn((_portal: bigint, _day: string, source: string) =>
            Promise.resolve(
                (options.attempts ?? []).find(item => item.source === source) ??
                    null,
            ),
        ),
        latestSyncedAt: jest.fn(() => {
            order.push('cursor');
            return Promise.resolve(
                options.cursor === undefined
                    ? new Date('2026-12-14T11:30:00Z')
                    : options.cursor,
            );
        }),
        earliestSyncedAt: jest.fn(() =>
            Promise.resolve(
                options.earliest === undefined ? null : options.earliest,
            ),
        ),
        upsertDay: jest.fn(() => Promise.resolve()),
        setRowsCount: jest.fn(() => Promise.resolve()),
    };
    const locks = {
        acquire: jest.fn(() => {
            order.push('lock');
            return Promise.resolve({ key: 'k', token: 't' });
        }),
        release: jest.fn(() => Promise.resolve()),
        holder: jest.fn(
            (): Promise<DayStoreLockHolder | null> => Promise.resolve(null),
        ),
    };
    const daySync = {
        syncDay: jest.fn(
            (): Promise<DayStoreDayResult> =>
                Promise.resolve({ day: '2026-12-14', outcome: 'ok', rows: 25 }),
        ),
    };
    const availability = {
        skipped: jest.fn(() => Promise.resolve(options.unavailable === true)),
        noteResults: jest.fn(() => Promise.resolve()),
    };
    const service = new DayStoreCallsTopUpService(
        pbx as never,
        portals as never,
        calls as never,
        syncs as never,
        locks as never,
        daySync as never,
        availability as never,
    );
    return { service, calls, syncs, locks, daySync, availability, order };
};

const sources = (calls: unknown[][]): unknown[] => calls.map(call => call[2]);

describe('DayStoreCallsTopUpService', () => {
    beforeEach(() => mockReadFromHour.mockReset());

    it('часы от floor(курсор − 2 ч) по местному времени перечитываются и заменяются целиком; курсор — после замка', async () => {
        const { service, calls, syncs, order } = setup();
        mockReadFromHour.mockResolvedValue({
            rows: [hour('2026-12-14', 12, 4), hour('2026-12-14', 14, 6)],
            withoutUser: 0,
            withoutDate: 0,
        });
        const result = await service.topUp(DOMAIN, { now });
        // Курсор 11:30Z = 14:30 МСК − 2 ч = 12:30 → с начала часа 12:00.
        expect(mockReadFromHour).toHaveBeenCalledWith('2026-12-14', 12);
        expect(calls.replaceFromHour).toHaveBeenCalledWith(
            1n,
            { day: '2026-12-14', hour: 12 },
            expect.any(Array),
            NOW,
        );
        expect(syncs.setRowsCount).toHaveBeenCalledWith(
            1n,
            '2026-12-14',
            'calls',
            30,
        );
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            1n,
            '2026-12-14',
            'calls_topup',
            {
                status: 'ok',
                rowsCount: 10,
                syncedAt: NOW,
                error: null,
            },
        );
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.ok);
        expect(order).toEqual(['lock', 'cursor']);
    });

    it('окно не раньше начала сегодняшнего дня: курсор 01:30 — часы с 00:00 (прошлый день перечитывает ночь)', async () => {
        const { service } = setup({ cursor: new Date('2026-12-14T22:30:00Z') });
        mockReadFromHour.mockResolvedValue({
            rows: [],
            withoutUser: 0,
            withoutDate: 0,
        });
        await service.topUp(DOMAIN, {
            now: () => new Date('2026-12-14T23:00:00Z'),
        });
        expect(mockReadFromHour).toHaveBeenCalledWith('2026-12-15', 0);
    });

    it('курсора нет — первый курсор от самой ранней полной загрузки телефонии', async () => {
        const { service, syncs } = setup({
            cursor: null,
            earliest: new Date('2026-12-14T06:00:00Z'),
        });
        mockReadFromHour.mockResolvedValue({
            rows: [],
            withoutUser: 0,
            withoutDate: 0,
        });
        await service.topUp(DOMAIN, { now });
        expect(syncs.earliestSyncedAt).toHaveBeenCalledWith(1n, 'calls');
        // 06:00Z = 09:00 МСК − 2 ч = 07:00.
        expect(mockReadFromHour).toHaveBeenCalledWith('2026-12-14', 7);
    });

    it('полных загрузок нет — полная загрузка сегодня, её начало — курсор', async () => {
        const { service, syncs, daySync } = setup({
            cursor: null,
            earliest: null,
        });
        const result = await service.topUp(DOMAIN, { now });
        expect(daySync.syncDay).toHaveBeenCalledWith(DOMAIN, '2026-12-14', {
            now,
            noLockWait: false,
        });
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            1n,
            '2026-12-14',
            'calls_topup',
            {
                status: 'ok',
                rowsCount: 25,
                syncedAt: NOW,
                error: null,
            },
        );
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.fullLoad);
    });

    it('первая загрузка не удалась — строка calls_topup_error, курсора нет', async () => {
        const { service, syncs, daySync } = setup({
            cursor: null,
            earliest: null,
        });
        daySync.syncDay.mockResolvedValue({
            day: '2026-12-14',
            outcome: DAY_STORE_SYNC_OUTCOME.locked,
            rows: 0,
        });
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.error);
        expect(sources(syncs.upsertDay.mock.calls)).toEqual([
            'calls_topup_error',
        ]);
    });

    it('сбой чтения — calls_topup_error, удачная строка не затирается, замок снят', async () => {
        const { service, syncs, locks } = setup();
        mockReadFromHour.mockRejectedValue(new Error('обрыв'));
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.error);
        expect(sources(syncs.upsertDay.mock.calls)).toEqual([
            'calls_topup_error',
        ]);
        expect(locks.release).toHaveBeenCalled();
    });

    it('попытка меньше 5 минут назад (в т. ч. неудачная) — Битрикс не трогаем', async () => {
        const { service, locks } = setup({
            attempts: [
                attempt(
                    'calls_topup_error',
                    new Date(NOW.getTime() - 2 * MINUTE),
                ),
            ],
        });
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.throttled);
        expect(locks.acquire).not.toHaveBeenCalled();
    });

    it('прошедший час не может уменьшиться: прочитано меньше, чем лежит, — ошибка, ничего не пишется', async () => {
        const { service, calls, syncs } = setup();
        // Лежит: 12:00 — 5 звонков (час прошёл), 15:00 — 4 (час идёт, сейчас 15:00 МСК).
        calls.hourCallTotals.mockResolvedValue(
            new Map([
                ['2026-12-14|12', 5],
                ['2026-12-14|15', 4],
            ]),
        );
        mockReadFromHour.mockResolvedValue({
            rows: [hour('2026-12-14', 12, 3), hour('2026-12-14', 15, 1)],
            withoutUser: 0,
            withoutDate: 0,
        });
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.error);
        expect(result.message).toContain('2026-12-14 12:00: 5 → 3');
        expect(result.message).not.toContain('15:00');
        expect(calls.replaceFromHour).not.toHaveBeenCalled();
        expect(sources(syncs.upsertDay.mock.calls)).toEqual([
            'calls_topup_error',
        ]);
    });

    it('текущий (ещё идущий) час не проверяется — запись идёт', async () => {
        const { service, calls } = setup();
        calls.hourCallTotals.mockResolvedValue(new Map([['2026-12-14|15', 4]]));
        mockReadFromHour.mockResolvedValue({
            rows: [hour('2026-12-14', 15, 1)],
            withoutUser: 0,
            withoutDate: 0,
        });
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.ok);
        expect(calls.replaceFromHour).toHaveBeenCalled();
    });

    it('лимит времени Битрикса — «повторить позже», строка calls_topup_error, без тревоги', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { service, syncs } = setup();
        mockReadFromHour.mockRejectedValue(
            Object.assign(new Error('Request failed'), {
                response: {
                    status: 503,
                    data: { error: 'OPERATION_TIME_LIMIT' },
                },
            }),
        );
        const result = await service.topUp(DOMAIN, { now });
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.deferred);
        expect(sources(syncs.upsertDay.mock.calls)).toEqual([
            'calls_topup_error',
        ]);
        warn.mockRestore();
    });

    it('телефония недоступна порталу (отметка на сутки) — Битрикс и база не трогаются', async () => {
        const { service, syncs, locks, daySync } = setup({ unavailable: true });
        const result = await service.topUp(DOMAIN, { now });
        expect(result).toEqual({
            day: '2026-12-14',
            outcome: 'unavailable',
            rows: 0,
        });
        expect(locks.acquire).not.toHaveBeenCalled();
        expect(syncs.findDay).not.toHaveBeenCalled();
        expect(daySync.syncDay).not.toHaveBeenCalled();
    });

    it('итог дочитки уходит в отметку «звонки недоступны» (ставит её только отказ)', async () => {
        const { service, availability } = setup();
        const result = await service.topUp(DOMAIN, { now });
        expect(availability.noteResults).toHaveBeenCalledWith(DOMAIN, [result]);
    });
});
