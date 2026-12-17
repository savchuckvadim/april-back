import { emptyKpiCallCounts, type KpiCallHourInput } from '@lib/kpi-day-store';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { emptyCalls, reduceCallRows } from '../lib/digest-calls.util';
import {
    addStoredCallHour,
    callsPartitionFromStore,
} from '../lib/digest-calls-store.util';
import { BITRIX_DAY_CALLS, STORE_DAY_HOURS } from './digest-day-store.fixture';
import { DIGEST_DAY } from './digest-use-case.fixture';

/**
 * Часы хранилища → партиция звонков дайджеста: на одних звонках дня она
 * та же, что старый путь строит из строк Битрикса (`reduceCallRows` по
 * выборке `>CALL_DURATION: 0`).
 */

const DAY = DIGEST_DAY as IsoDate;

const hour = (patch: Partial<KpiCallHourInput>): KpiCallHourInput => ({
    day: DAY,
    hour: 10,
    userId: 42,
    ...emptyKpiCallCounts(),
    ...patch,
});

describe('callsPartitionFromStore', () => {
    it('час хранилища → ячейка: эфир, направления, бакеты длительности, час', () => {
        const cell = emptyCalls();
        addStoredCallHour(
            cell,
            hour({
                hour: 11,
                callsAll: 9,
                calls30: 4,
                calls60: 3,
                calls180: 2,
                calls300: 1,
                calls600: 1,
                callsAnswered: 6,
                callsIn: 2,
                callsOut: 3,
                secondsIn: 400,
                secondsOut: 500,
                secondsAll: 950,
            }),
        );

        expect(cell.callsCount).toBe(6);
        expect(cell.airtimeSeconds).toBe(950);
        expect(cell.incoming).toEqual({ count: 2, seconds: 400 });
        expect(cell.outgoing).toEqual({ count: 3, seconds: 500 });
        // «Все» — звонки длиннее 0 с (наборы без разговора не в счёт).
        expect(cell.byDuration).toEqual({
            all: 6,
            '30': 4,
            '60': 3,
            '180': 2,
            '300': 1,
            '600': 1,
        });
        expect(cell.byHour[11]).toEqual({ hour: 11, calls: 6, seconds: 950 });
        expect(cell.byHour[10]).toEqual({ hour: 10, calls: 0, seconds: 0 });
    });

    it('на одних звонках дня — та же партиция, что из строк Битрикса', () => {
        const fromBitrix = reduceCallRows(DAY, BITRIX_DAY_CALLS, {
            truncated: false,
            builtAt: 'x',
        });
        const fromStore = callsPartitionFromStore(DAY, STORE_DAY_HOURS, 'x');

        expect(fromStore.byUser).toEqual(fromBitrix.byUser);
        expect(Object.keys(fromStore.byUser).sort()).toEqual(['42', '7']);
        expect(fromStore.byUser['42'].callsCount).toBe(4);
        expect(fromStore.byUser['7'].byDuration['600']).toBe(2);
        expect(fromStore.truncated).toBe(false);
        // Звонков с сотрудником (у Битрикса — ещё строка без сотрудника).
        expect(fromStore.rowsFetched).toBe(7);
    });

    it('часы чужого дня и часы без звонков длиннее 0 с отброшены', () => {
        const partition = callsPartitionFromStore(
            DAY,
            [
                hour({ callsAll: 3, callsAnswered: 1, secondsAll: 10 }),
                hour({ day: '2026-10-15', callsAll: 5, callsAnswered: 5 }),
                hour({ userId: 8, callsAll: 4 }),
            ],
            'x',
        );

        expect(Object.keys(partition.byUser)).toEqual(['42']);
        expect(partition.byUser['42'].callsCount).toBe(1);
        expect(partition.rowsFetched).toBe(1);
    });
});
