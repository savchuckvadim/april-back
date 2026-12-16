import {
    isPlanWorkingDay,
    planCalendarYears,
    planNormPeriodOf,
    planYearHolidays,
    PlanWorkingDaysCounter,
} from '../domain/plan-calendar.util';
import { normStatuses } from '../domain/plan-norm-status.util';
import type { PlanNormRecord } from '../domain/plan-days.types';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';

const calendar = {
    weekHolidays: [0, 6],
    yearHolidays: new Set(['1.1', '4.11']),
};

describe('рабочие дни и периоды норм', () => {
    it('выходной недели и праздник «день.месяц» — нерабочие', () => {
        expect(isPlanWorkingDay(calendar, '2026-12-07')).toBe(true);
        expect(isPlanWorkingDay(calendar, '2026-12-06')).toBe(false);
        expect(isPlanWorkingDay(calendar, '2026-11-04')).toBe(false);
        expect(isPlanWorkingDay(calendar, '2027-01-01')).toBe(false);
    });

    it('портал 7/7 (выходных нет) — суббота рабочая', () => {
        expect(
            isPlanWorkingDay(
                { weekHolidays: [], yearHolidays: new Set() },
                '2026-12-05',
            ),
        ).toBe(true);
    });

    it('переносы РФ: рабочая суббота — рабочая, перенесённый выходной в будни — выходной', () => {
        const withTransfers = {
            ...calendar,
            extraWorkdays: new Set(['2026-12-05']),
            extraHolidays: new Set(['2026-12-07']),
        };
        expect(isPlanWorkingDay(withTransfers, '2026-12-05')).toBe(true);
        expect(isPlanWorkingDay(withTransfers, '2026-12-07')).toBe(false);
        expect(isPlanWorkingDay(withTransfers, '2026-12-08')).toBe(true);
    });

    it('неделя — пн–вс, в том числе для воскресенья и через границу месяца', () => {
        expect(planNormPeriodOf('week', '2026-12-13')).toMatchObject({
            from: '2026-12-07',
            to: '2026-12-13',
        });
        expect(planNormPeriodOf('week', '2026-12-31')).toMatchObject({
            from: '2026-12-28',
            to: '2027-01-03',
        });
    });

    it('месяц, квартал, год, день — календарные границы', () => {
        expect(planNormPeriodOf('month', '2026-02-10')).toMatchObject({
            from: '2026-02-01',
            to: '2026-02-28',
        });
        expect(planNormPeriodOf('quarter', '2026-11-15')).toMatchObject({
            from: '2026-10-01',
            to: '2026-12-31',
        });
        expect(planNormPeriodOf('year', '2026-11-15')).toMatchObject({
            from: '2026-01-01',
            to: '2026-12-31',
        });
        expect(planNormPeriodOf('day', '2026-11-15')).toMatchObject({
            from: '2026-11-15',
            to: '2026-11-15',
        });
    });

    it('рабочие дни периода считаются с праздниками и запоминаются', () => {
        const counter = new PlanWorkingDaysCounter(calendar);
        const november = planNormPeriodOf('month', '2026-11-10');
        expect(counter.count(november)).toBe(20);
        expect(counter.count(november)).toBe(20);
    });
});

describe('календарь планов: праздники и годы', () => {
    it('праздники графика для планов: «01.01» и «1.1» — один день, мусор отброшен', () => {
        const holidays = planYearHolidays(
            new Set(['01.01', '1.1', '04.11', 'abc']),
        );

        expect([...holidays].sort()).toEqual(['1.1', '4.11']);
        expect(
            isPlanWorkingDay(
                { weekHolidays: [0, 6], yearHolidays: holidays },
                '2026-11-04',
            ),
        ).toBe(false);
    });

    it('годы календаря РФ — только те, что задевает период (неделя — на 6 дней за края)', () => {
        expect(planCalendarYears('2026-11-01', '2026-11-30')).toEqual([2026]);
        expect(planCalendarYears('2026-10-01', '2026-12-31')).toEqual([
            2026, 2027,
        ]);
        expect(planCalendarYears('2027-01-01', '2027-01-31')).toEqual([
            2026, 2027,
        ]);
        expect(planCalendarYears('2026-01-10', '2026-12-20')).toEqual([2026]);
    });
});

describe('состояние версий норм', () => {
    const base = {
        userId: null,
        code: PLAN_INDICATOR_CODES.calls_done,
        unit: 'month' as const,
        value: 1,
        createdBy: null,
    };
    const norms: PlanNormRecord[] = [
        { ...base, id: 'old', validFrom: '2000-01-01', createdAt: 1 },
        { ...base, id: 'current', validFrom: '2026-12-01', createdAt: 2 },
        { ...base, id: 'next', validFrom: '2027-01-01', createdAt: 3 },
        {
            ...base,
            id: 'mine',
            userId: 25,
            validFrom: '2026-01-01',
            createdAt: 4,
        },
    ];

    it('действует последняя начавшаяся, старые — история, будущая — future; адресаты раздельно', () => {
        const statuses = normStatuses(norms, '2026-12-15');
        expect(Object.fromEntries(statuses)).toEqual({
            old: 'superseded',
            current: 'active',
            next: 'future',
            mine: 'active',
        });
    });
});
