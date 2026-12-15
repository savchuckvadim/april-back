import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import { calcPlanPeriod } from '../domain/plan-day-calc.util';
import type { PlanNormRecord } from '../domain/plan-days.types';
import { normTimeline, pickNorm } from '../domain/plan-norm-select.util';

const CALLS = PLAN_INDICATOR_CODES.calls_done;
const USER = 25;

let seq = 0;
const norm = (overrides: Partial<PlanNormRecord>): PlanNormRecord => {
    seq += 1;
    return {
        id: `n${seq}`,
        userId: null,
        code: CALLS,
        unit: 'day',
        value: 10,
        validFrom: '2000-01-01',
        createdAt: seq,
        createdBy: null,
        ...overrides,
    };
};

const pick = (norms: PlanNormRecord[], day: string): number | null =>
    pickNorm(normTimeline(norms, USER, CALLS), day)?.value ?? null;

describe('выбор нормы: позже начавшая действовать, при равной дате — личная', () => {
    it('общая норма с 01.01 перекрывает перенесённые личные «действует всегда»', () => {
        const norms = [
            norm({ userId: USER, value: 4 }),
            norm({ value: 10, validFrom: '2026-01-01' }),
        ];
        expect(pick(norms, '2025-12-31')).toBe(4);
        expect(pick(norms, '2026-01-01')).toBe(10);
    });

    it('личная с 10.01 перекрывает общую с 01.01', () => {
        const norms = [
            norm({ value: 10, validFrom: '2026-01-01' }),
            norm({ userId: USER, value: 4, validFrom: '2026-01-10' }),
        ];
        expect(pick(norms, '2026-01-09')).toBe(10);
        expect(pick(norms, '2026-01-10')).toBe(4);
    });

    it('одна дата начала — личная', () => {
        const norms = [
            norm({ value: 10, validFrom: '2026-01-01' }),
            norm({ userId: USER, value: 4, validFrom: '2026-01-01' }),
        ];
        expect(pick(norms, '2026-02-01')).toBe(4);
    });

    it('только общая или только личная — она; нет ни одной до дня — null', () => {
        expect(pick([norm({ value: 7 })], '2026-01-01')).toBe(7);
        expect(pick([norm({ userId: USER, value: 3 })], '2026-01-01')).toBe(3);
        expect(
            pick([norm({ validFrom: '2027-01-01' })], '2026-12-31'),
        ).toBeNull();
    });

    it('в расчёте периода: 9 января — общая, 12 января — личная', () => {
        const result = calcPlanPeriod({
            userIds: [USER],
            codes: [CALLS],
            from: '2026-01-09',
            to: '2026-01-12',
            byDay: true,
            data: {
                norms: [
                    norm({ value: 10, validFrom: '2026-01-01' }),
                    norm({ userId: USER, value: 4, validFrom: '2026-01-10' }),
                ],
                days: [],
                overrides: [],
            },
            calendar: { weekHolidays: [0, 6], yearHolidays: new Set() },
        });
        // 9 января — пятница, 10–11 — выходные, 12 — понедельник.
        expect(result.users[0].values[0].days?.map(day => day.plan)).toEqual([
            10, 0, 0, 4,
        ]);
    });
});
