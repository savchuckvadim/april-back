import { Logger } from '@nestjs/common';
import type { KpiDaySyncState } from '@lib/kpi-day-store';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
    type DayStoreSyncOptions,
} from '../lib/day-store-sync.types';
import {
    catchUpDays,
    DayStoreNightlyService,
} from '../services/day-store-nightly.service';

const DOMAIN = 'april-garant.bitrix24.ru';
const TODAY = '2026-12-15';

const okState = (day: string): KpiDaySyncState => ({
    day,
    source: 'events',
    status: 'ok',
    rowsCount: 1,
    syncedAt: new Date('2026-12-15T00:00:00Z'),
    attemptedAt: null,
    closedAt: null,
    error: null,
    checkResult: null,
    emptyReadMark: null,
});

const setup = (states: KpiDaySyncState[] = []) => {
    const order: string[] = [];
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const syncs = { listRange: jest.fn(() => Promise.resolve(states)) };
    const topUps = {
        topUp: jest.fn((): Promise<DayStoreDayResult> => {
            order.push('topup');
            return Promise.resolve({
                day: TODAY,
                outcome: DAY_STORE_SYNC_OUTCOME.ok,
                rows: 3,
            });
        }),
    };
    const sync = {
        syncDays: jest.fn<
            Promise<DayStoreDayResult[]>,
            [string, string[], DayStoreSyncOptions?]
        >((_domain, days) => {
            order.push(`sync:${days.join(',')}`);
            return Promise.resolve(
                days.map(day => ({
                    day,
                    outcome: DAY_STORE_SYNC_OUTCOME.ok,
                    rows: 1,
                })),
            );
        }),
    };
    const callsTopUps = {
        topUp: jest.fn((): Promise<DayStoreDayResult> => {
            order.push('calls-topup');
            return Promise.resolve({
                day: TODAY,
                outcome: DAY_STORE_SYNC_OUTCOME.ok,
                rows: 5,
            });
        }),
    };
    const callsSync = {
        syncDays: jest.fn<
            Promise<DayStoreDayResult[]>,
            [string, string[], DayStoreSyncOptions?]
        >((_domain, days) => {
            order.push(`calls:${days.join(',')}`);
            return Promise.resolve(
                days.map(day => ({
                    day,
                    outcome: DAY_STORE_SYNC_OUTCOME.ok,
                    rows: 2,
                })),
            );
        }),
    };
    const selfCheck = {
        run: jest.fn(() => {
            order.push('self-check');
            return Promise.resolve();
        }),
    };
    const service = new DayStoreNightlyService(
        portals as never,
        syncs as never,
        topUps as never,
        sync as never,
        callsTopUps as never,
        callsSync as never,
        selfCheck as never,
    );
    return { service, order, sync, selfCheck, topUps, callsTopUps, callsSync };
};

describe('DayStoreNightlyService', () => {
    it('порядок: записи (дочитка → перечитка трёх дней → догон) → телефония (то же) → самопроверка', async () => {
        const { service, order } = setup();
        await service.run(DOMAIN, TODAY);
        expect(order[0]).toBe('topup');
        expect(order[1]).toBe('sync:2026-12-12,2026-12-13,2026-12-14');
        expect(order[2]).toMatch(/^sync:/);
        expect(order[3]).toBe('calls-topup');
        expect(order[4]).toBe('calls:2026-12-12,2026-12-13,2026-12-14');
        expect(order[5]).toMatch(/^calls:/);
        expect(order[6]).toBe('self-check');
    });

    it('догон телефонии — по своим строкам состояния (source calls), сбой дня телефонии — в итог', async () => {
        const { service, callsSync } = setup();
        const error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
        callsSync.syncDays.mockResolvedValueOnce([
            {
                day: '2026-12-12',
                outcome: DAY_STORE_SYNC_OUTCOME.error,
                rows: 0,
                message: 'обрыв',
            },
        ]);
        const result = await service.run(DOMAIN, TODAY);
        expect(result.callsTopUp?.outcome).toBe(DAY_STORE_SYNC_OUTCOME.ok);
        expect(result.failures).toEqual(['звонки 2026-12-12: error — обрыв']);
        expect(result.callsCatchUp).toHaveLength(10);
        error.mockRestore();
    });

    it('догон: дни, не готовые к сверке (нет загрузки, ошибка, загружен во время дня), свежие первыми, не больше 10', async () => {
        const { service, sync } = setup([
            okState('2026-12-11'),
            { ...okState('2026-12-10'), status: 'error' },
            // Загружен только во время самого дня — не готов.
            {
                ...okState('2026-12-09'),
                syncedAt: new Date('2026-12-09T12:00:00Z'),
            },
        ]);
        const result = await service.run(DOMAIN, TODAY);
        const catchUp = sync.syncDays.mock.calls[1][1];
        expect(catchUp).toHaveLength(10);
        expect(catchUp[0]).toBe('2026-12-10');
        expect(catchUp[1]).toBe('2026-12-09');
        expect(catchUp).not.toContain('2026-12-11');
        expect(catchUp).not.toContain('2026-12-14');
        expect(result.catchUp).toHaveLength(10);
    });

    it('всё загружено — догона нет', async () => {
        const days = Array.from({ length: 60 }, (_, index) => {
            const date = new Date(Date.UTC(2026, 11, 14 - index));
            return date.toISOString().slice(0, 10);
        });
        const { service, sync } = setup(days.map(okState));
        await service.run(DOMAIN, TODAY);
        expect(sync.syncDays).toHaveBeenCalledTimes(1);
    });

    it('каждый шаг в своём try/catch: упавшая дочитка и самопроверка не отменяют остальное; итог — с тревогой', async () => {
        const { service, topUps, selfCheck, sync } = setup();
        const error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
        topUps.topUp.mockRejectedValue(new Error('замок'));
        selfCheck.run.mockRejectedValue(new Error('Битрикс недоступен'));
        const result = await service.run(DOMAIN, TODAY);
        expect(sync.syncDays).toHaveBeenCalled();
        expect(result.failures).toEqual([
            'дочитка: замок',
            'самопроверка: Битрикс недоступен',
        ]);
        expect(error).toHaveBeenCalledWith(
            expect.stringContaining('сбоев 2'),
            expect.objectContaining({ telegram: true }),
        );
        error.mockRestore();
    });

    it('дочитка вернула ошибку (первый курсор не заведён) — сбой ночи', async () => {
        const { service, topUps } = setup();
        const error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
        topUps.topUp.mockResolvedValue({
            day: TODAY,
            outcome: DAY_STORE_SYNC_OUTCOME.error,
            rows: 0,
            message: 'первый курсор дочитки не заведён',
        });
        const result = await service.run(DOMAIN, TODAY);
        expect(result.failures[0]).toContain('первый курсор');
        error.mockRestore();
    });

    it('catchUpDays: свежие первыми, без исключённых, режет до 10', () => {
        expect(
            catchUpDays(
                ['2026-12-01', '2026-12-02', '2026-12-03'],
                new Set(['2026-12-03']),
            ),
        ).toEqual(['2026-12-02', '2026-12-01']);
    });

    it('нет прав на телефонию — звонки до конца ночи пропускаются одной строкой warn, без сбоев', async () => {
        const { service, callsTopUps, callsSync } = setup();
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        callsTopUps.topUp.mockResolvedValue({
            day: TODAY,
            outcome: DAY_STORE_SYNC_OUTCOME.unavailable,
            rows: 0,
            message: 'ACCESS_DENIED',
        });
        const result = await service.run(DOMAIN, TODAY);
        expect(callsSync.syncDays).not.toHaveBeenCalled();
        expect(result.failures).toEqual([]);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('телефония недоступна порталу'),
        );
        warn.mockRestore();
    });

    it('фоновые загрузки ночи ждут сброса окна лимита Битрикса; в замке — «ночная задача»', async () => {
        const { service, sync, callsSync } = setup();
        await service.run(DOMAIN, TODAY);
        expect(sync.syncDays.mock.calls[0][2]).toEqual({
            waitForLimit: true,
            lockKind: 'nightly',
        });
        expect(callsSync.syncDays.mock.calls[0][2]).toEqual({
            waitForLimit: true,
            lockKind: 'nightly',
        });
    });
});
