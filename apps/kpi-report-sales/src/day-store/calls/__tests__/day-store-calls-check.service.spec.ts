import { Logger } from '@nestjs/common';
import {
    emptyKpiCallCounts,
    shiftIsoDay,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import type { ICallingStatisticResult } from '../../../report/types/calling-statistic.type';
import {
    compareCallingCounts,
    formatCallsCheckLine,
} from '../lib/call-check.util';
import { DayStoreCallsCheckService } from '../services/day-store-calls-check.service';

const mockCallingGet = jest.fn<Promise<ICallingStatisticResult[]>, unknown[]>();
jest.mock('../../../report/use-cases/kpi-calling-statistic.use-case', () => ({
    CallingStatisticUseCase: jest.fn().mockImplementation(() => ({
        get: mockCallingGet,
    })),
}));

const DOMAIN = 'april-garant.bitrix24.ru';
const USERS = [{ ID: '7', NAME: 'Анна', LAST_NAME: 'Тестова' }];

const legacyRow = (counts: number[]): ICallingStatisticResult => ({
    user: USERS[0],
    userName: 'Анна',
    callings: (['all', 30, 60, 180, 300, 600] as const).map((id, index) => ({
        id,
        action: 'Наборов номера',
        count: counts[index],
        duration: 0,
    })) as ICallingStatisticResult['callings'],
});

const STORED = new Map([
    [
        7,
        {
            ...emptyKpiCallCounts(),
            callsAll: 10,
            calls30: 6,
            calls60: 4,
            calls180: 2,
            calls300: 1,
            calls600: 0,
        },
    ],
]);

const readyState = (day: string): KpiDaySyncState => ({
    day,
    source: 'calls',
    status: 'ok',
    rowsCount: 10,
    syncedAt: new Date(`${shiftIsoDay(day, 1)}T03:00:00Z`),
    attemptedAt: null,
    closedAt: null,
    error: null,
    checkResult: null,
    emptyReadMark: null,
});

const setup = (states: KpiDaySyncState[]) => {
    const pbx = {
        init: jest.fn(() => Promise.resolve({ bitrix: { api: {} } })),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const syncs = { listRange: jest.fn(() => Promise.resolve(states)) };
    const calls = { sumByUsers: jest.fn(() => Promise.resolve(STORED)) };
    const service = new DayStoreCallsCheckService(
        pbx as never,
        portals as never,
        syncs as never,
        calls as never,
    );
    return { service, pbx, syncs, calls };
};

describe('сверка телефонии хранилища со старой статистикой звонков', () => {
    beforeEach(() => mockCallingGet.mockReset());

    it('пары «сотрудник × бакет»: совпадения, ненулевые и расхождения — только с id', () => {
        const comparison = compareCallingCounts(
            [legacyRow([10, 6, 4, 2, 2, 0])],
            STORED,
        );
        expect(comparison).toEqual({
            matched: 5,
            matchedNonZero: 4,
            mismatched: 1,
            sample: ['сотрудник 7 300: 2 → 1'],
        });
        expect(
            formatCallsCheckLine(
                '[day-store check] d 2026-12-14…2026-12-14',
                comparison,
            ),
        ).toBe(
            '[day-store check] d 2026-12-14…2026-12-14 звонки: совпало 5 (из них ненулевых 4), ' +
                'расхождений 1, первые 1: сотрудник 7 300: 2 → 1',
        );
    });

    it('дни готовы — старый счёт тем же use-case и суммы часов хранилища, итог в журнал', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { service, syncs, calls } = setup([readyState('2026-12-14')]);
        mockCallingGet.mockResolvedValue([legacyRow([10, 6, 4, 2, 1, 0])]);
        const result = await service.checkOrThrow(
            DOMAIN,
            { from: '2026-12-14', to: '2026-12-14' },
            USERS,
        );
        expect(syncs.listRange).toHaveBeenCalledWith(
            1n,
            '2026-12-14',
            '2026-12-14',
            'calls',
        );
        expect(mockCallingGet).toHaveBeenCalledWith({
            domain: DOMAIN,
            filters: {
                departament: USERS,
                dateFrom: '2026-12-14',
                dateTo: '2026-12-14',
            },
        });
        expect(calls.sumByUsers).toHaveBeenCalledWith({
            portalId: 1n,
            from: '2026-12-14',
            to: '2026-12-14',
            userIds: [7],
        });
        expect(result?.mismatched).toBe(0);
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('расхождений 0'),
        );
        log.mockRestore();
    });

    it('день не готов — сверка пропущена, Битрикс не трогаем', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { service, pbx } = setup([]);
        const result = await service.checkOrThrow(
            DOMAIN,
            { from: '2026-12-14', to: '2026-12-14' },
            USERS,
        );
        expect(result).toBeNull();
        expect(pbx.init).not.toHaveBeenCalled();
        log.mockRestore();
    });
});
