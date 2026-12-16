import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import { calcPlanPeriod } from '../domain/plan-day-calc.util';
import type {
    PlanDayRecord,
    PlanNormRecord,
    PlanOverrideRecord,
    PlanPeriodData,
} from '../domain/plan-days.types';
import type { PlanWorkCalendar } from '../domain/plan-calendar.util';
import type { PlanNormPeriodUnit } from '../constants/plan-days.const';

/**
 * Декабрь 2026: 1-е — вторник, 23 рабочих дня (пн–пт). 7–13 декабря —
 * неделя пн–вс. Праздники графика задаются в тестах «день.месяц».
 */
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const SALES = PLAN_INDICATOR_CODES.sales_count;
const USER = 25;
const OTHER = 31;

const calendar = (holidays: string[] = []): PlanWorkCalendar => ({
    weekHolidays: [0, 6],
    yearHolidays: new Set(holidays),
});

let seq = 0;
function norm(
    unit: PlanNormPeriodUnit,
    value: number,
    overrides: Partial<PlanNormRecord> = {},
): PlanNormRecord {
    seq += 1;
    return {
        id: `n${seq}`,
        userId: null,
        code: CALLS,
        unit,
        value,
        validFrom: '2000-01-01',
        createdAt: seq,
        createdBy: null,
        ...overrides,
    };
}

const day = (dayIso: string, share: number, userId = USER): PlanDayRecord => ({
    userId,
    day: dayIso,
    share,
    reason: null,
    comment: null,
    updatedBy: null,
    updatedAt: null,
});

const override = (
    dayIso: string,
    value: number,
    code = CALLS,
): PlanOverrideRecord => ({
    userId: USER,
    day: dayIso,
    code,
    value,
    comment: null,
    updatedBy: null,
    updatedAt: null,
});

function plan(
    data: Partial<PlanPeriodData>,
    from: string,
    to: string,
    options: {
        calendar?: PlanWorkCalendar;
        userId?: number;
        code?: typeof CALLS;
    } = {},
) {
    const result = calcPlanPeriod({
        userIds: [options.userId ?? USER],
        codes: [options.code ?? CALLS],
        from,
        to,
        byDay: true,
        data: { norms: [], days: [], overrides: [], ...data },
        calendar: options.calendar ?? calendar(),
    });
    return result.users[0].values[0];
}

describe('calcPlanPeriod — план по дням', () => {
    it('норма на день: рабочие дни как есть, выходной и праздник — 0', () => {
        const value = plan(
            { norms: [norm('day', 10)] },
            '2026-12-04',
            '2026-12-08',
            { calendar: calendar(['7.12']) },
        );
        // пт 4 — 10, сб/вс — 0, пн 7 — праздник 0, вт 8 — 10
        expect(value.days?.map(item => item.plan)).toEqual([10, 0, 0, 0, 10]);
        expect(value.plan).toBe(20);
    });

    it('норма на неделю делится на рабочие дни этой недели (с праздником — на 4)', () => {
        const week = plan(
            { norms: [norm('week', 50)] },
            '2026-12-07',
            '2026-12-13',
        );
        expect(week.plan).toBe(50);
        expect(week.days?.[0].plan).toBe(10);

        const holiday = plan(
            { norms: [norm('week', 40)] },
            '2026-12-07',
            '2026-12-13',
            { calendar: calendar(['9.12']) },
        );
        expect(holiday.days?.map(item => item.plan)).toEqual([
            10, 10, 0, 10, 10, 0, 0,
        ]);
        expect(holiday.plan).toBe(40);
    });

    it('норма на месяц: полный месяц без отсутствий — ровно норма, часть — по рабочим дням', () => {
        expect(
            plan({ norms: [norm('month', 100)] }, '2026-12-01', '2026-12-31')
                .plan,
        ).toBe(100);
        // 1–4 декабря: 4 рабочих дня из 23
        expect(
            plan({ norms: [norm('month', 230)] }, '2026-12-01', '2026-12-04')
                .plan,
        ).toBe(40);
    });

    it('норма на квартал и год — на рабочие дни квартала и года', () => {
        // IV квартал 2026: 22 + 21 + 23 = 66 рабочих дней (пн–пт)
        expect(
            plan({ norms: [norm('quarter', 660)] }, '2026-12-01', '2026-12-31')
                .plan,
        ).toBe(230);
        expect(
            plan({ norms: [norm('quarter', 660)] }, '2026-10-01', '2026-12-31')
                .plan,
        ).toBe(660);
        // 2026 год: 261 рабочий день пн–пт
        expect(
            plan({ norms: [norm('year', 2610)] }, '2026-12-01', '2026-12-31')
                .plan,
        ).toBe(230);
    });

    it('личная норма перекрывает общую, остальным — общая', () => {
        const norms = [norm('day', 10), norm('day', 4, { userId: USER })];
        expect(plan({ norms }, '2026-12-07', '2026-12-07').plan).toBe(4);
        expect(
            plan({ norms }, '2026-12-07', '2026-12-07', { userId: OTHER }).plan,
        ).toBe(10);
    });

    it('личная норма действует только с даты начала; до неё — общая', () => {
        const norms = [
            norm('day', 10),
            norm('day', 4, { userId: USER, validFrom: '2026-12-08' }),
        ];
        const value = plan({ norms }, '2026-12-07', '2026-12-08');
        expect(value.days?.map(item => item.plan)).toEqual([10, 4]);
    });

    it('версия по valid_from: месяц — две нормы, каждая на свои дни; прошлое — по своей версии', () => {
        const norms = [
            norm('month', 230),
            norm('month', 460, { validFrom: '2026-12-14' }),
        ];
        // 1–11 декабря: 9 рабочих дней × 10; 14–31: 14 рабочих дней × 20
        expect(plan({ norms }, '2026-12-01', '2026-12-31').plan).toBe(370);
        // Ноябрь считается по старой версии, новая его не трогает.
        expect(plan({ norms }, '2026-11-02', '2026-11-02').plan).toBeCloseTo(
            230 / 21,
            6,
        );
    });

    it('две версии с одной датой начала — действует созданная позже', () => {
        const norms = [
            norm('day', 7, { createdAt: 200 }),
            norm('day', 5, { createdAt: 100 }),
        ];
        expect(plan({ norms }, '2026-12-07', '2026-12-07').plan).toBe(7);
    });

    it('доля дня 0 и 0.5 уменьшает план дня и месяца', () => {
        const norms = [norm('month', 230)];
        const value = plan(
            { norms, days: [day('2026-12-07', 0), day('2026-12-08', 0.5)] },
            '2026-12-01',
            '2026-12-31',
        );
        expect(value.plan).toBe(215);
        expect(value.days?.find(item => item.day === '2026-12-07')?.plan).toBe(
            0,
        );
        expect(value.days?.find(item => item.day === '2026-12-08')?.plan).toBe(
            5,
        );
    });

    it('доля чужого сотрудника на план не влияет', () => {
        const value = plan(
            { norms: [norm('day', 10)], days: [day('2026-12-07', 0, OTHER)] },
            '2026-12-07',
            '2026-12-07',
        );
        expect(value.plan).toBe(10);
    });

    it('правка перекрывает всё: норму, долю дня и выходной', () => {
        const value = plan(
            {
                norms: [norm('day', 10)],
                days: [day('2026-12-07', 0)],
                overrides: [
                    override('2026-12-07', 3),
                    override('2026-12-05', 6),
                ],
            },
            '2026-12-05',
            '2026-12-07',
        );
        expect(value.days?.map(item => item.plan)).toEqual([6, 0, 3]);
        expect(value.plan).toBe(9);
    });

    it('правка без нормы тоже задаёт план', () => {
        const value = plan(
            { overrides: [override('2026-12-07', 3)] },
            '2026-12-07',
            '2026-12-08',
        );
        expect(value.plan).toBe(3);
        expect(value.days?.map(item => item.plan)).toEqual([3, null]);
    });

    it('«не зависит от отсутствий» (продажи): доля дня не учитывается, выходной — 0', () => {
        const value = plan(
            {
                norms: [norm('day', 2, { code: SALES })],
                days: [day('2026-12-07', 0)],
            },
            '2026-12-06',
            '2026-12-07',
            { code: SALES },
        );
        expect(value.days?.map(item => item.plan)).toEqual([0, 2]);
    });

    it('нормы нет — плана нет (null), а не ноль', () => {
        const value = plan({}, '2026-12-01', '2026-12-31');
        expect(value.plan).toBeNull();
        expect(value.days?.every(item => item.plan === null)).toBe(true);
    });

    it('норма начинается позже периода — плана нет', () => {
        const value = plan(
            { norms: [norm('day', 10, { validFrom: '2027-01-01' })] },
            '2026-12-01',
            '2026-12-31',
        );
        expect(value.plan).toBeNull();
    });

    it('без byDay разбивки по дням нет; дубли сотрудников и кодов схлопнуты', () => {
        const result = calcPlanPeriod({
            userIds: [USER, USER],
            codes: [CALLS, CALLS],
            from: '2026-12-01',
            to: '2026-12-31',
            data: { norms: [norm('month', 100)], days: [], overrides: [] },
            calendar: calendar(),
        });
        expect(result.users).toHaveLength(1);
        expect(result.users[0].values).toEqual([{ code: CALLS, plan: 100 }]);
    });

    it('сумма месяца без хвостов плавающей точки (100 / 23 × 23 = 100)', () => {
        const value = plan(
            { norms: [norm('month', 100)] },
            '2026-12-01',
            '2026-12-31',
        );
        expect(value.plan).toBe(100);
        expect(value.days?.[0].plan).toBe(4.347826);
    });
});
