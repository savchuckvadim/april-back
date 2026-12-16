import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
} from '../../constants/plan-indicators.const';
import { calcPlanPeriod } from '../domain/plan-day-calc.util';
import type {
    PlanNormRecord,
    PlanPeriodResult,
} from '../domain/plan-days.types';
import {
    changedPeriodCodes,
    mirrorPeriods,
    mirrorFieldValue,
    mirrorOverflows,
    mirrorWrites,
    normTargetsOf,
    sameFieldValue,
} from '../domain/plan-mirror.util';

const CALLS = PLAN_INDICATOR_CODES.calls_done;
const SALES = PLAN_INDICATOR_CODES.sales_count;
const OFFERS = PLAN_INDICATOR_CODES.offers_sent;

/** Пн–пт, праздники РФ «день.месяц». */
const CALENDAR = {
    weekHolidays: [0, 6],
    yearHolidays: new Set(['1.1', '2.1', '7.1', '23.2', '8.3', '4.11']),
};

const norm = (overrides: Partial<PlanNormRecord>): PlanNormRecord => ({
    id: 'n',
    userId: 25,
    code: CALLS,
    unit: 'month',
    value: 0,
    validFrom: '2000-01-01',
    createdAt: 1,
    createdBy: null,
    ...overrides,
});

/** План зеркала: период из конфига вокруг «сегодня», только нормы. */
function mirrorPlan(
    norms: PlanNormRecord[],
    periodType: (typeof PLAN_PERIOD_TYPE)[keyof typeof PLAN_PERIOD_TYPE],
    today = '2026-11-16',
): PlanPeriodResult {
    const [period] = mirrorPeriods(
        [{ code: CALLS, periodType }],
        [CALLS],
        today,
    );
    return calcPlanPeriod({
        userIds: [25],
        codes: period.codes,
        from: period.from,
        to: period.to,
        data: { norms, days: [], overrides: [] },
        calendar: CALENDAR,
    });
}

const active = (values: Record<string, number | null>) => [
    {
        userId: 25,
        active: true,
        values: Object.entries(values).map(([code, value]) => ({
            code,
            value,
        })),
    },
];

describe('зеркало в поля — значение на текущий период из конфига', () => {
    it('периоды: показатели группируются по периоду задания плана, границы — вокруг сегодня', () => {
        expect(
            mirrorPeriods(
                [
                    { code: CALLS, periodType: PLAN_PERIOD_TYPE.quarter },
                    { code: SALES, periodType: PLAN_PERIOD_TYPE.month },
                ],
                [CALLS, SALES, OFFERS],
                '2026-11-16',
            ),
        ).toEqual([
            {
                periodType: PLAN_PERIOD_TYPE.quarter,
                from: '2026-10-01',
                to: '2026-12-31',
                codes: [CALLS],
            },
            {
                periodType: PLAN_PERIOD_TYPE.month,
                from: '2026-11-01',
                to: '2026-11-30',
                codes: [SALES, OFFERS],
            },
        ]);
    });

    it('квартальная норма 100 при периоде «квартал» — в поле ровно 100', () => {
        const plans = mirrorPlan(
            [norm({ unit: 'quarter', value: 100 })],
            PLAN_PERIOD_TYPE.quarter,
        );

        expect(mirrorWrites([plans], active({ [CALLS]: null }))).toEqual([
            { userId: 25, code: CALLS, value: 100 },
        ]);
    });

    it('перенесённая ставка 33.33 при квартале — 99.99 → округление один раз в конце → 100', () => {
        const plans = mirrorPlan(
            [norm({ unit: 'month', value: 33.33 })],
            PLAN_PERIOD_TYPE.quarter,
        );

        expect(mirrorWrites([plans], active({ [CALLS]: 7 }))).toEqual([
            { userId: 25, code: CALLS, value: 100 },
        ]);
    });

    it('месячная норма 30 при периоде «квартал» — 90; при «год» — 360', () => {
        const month30 = [norm({ unit: 'month', value: 30 })];

        expect(
            mirrorWrites(
                [mirrorPlan(month30, PLAN_PERIOD_TYPE.quarter)],
                active({ [CALLS]: 30 }),
            ),
        ).toEqual([{ userId: 25, code: CALLS, value: 90 }]);
        expect(
            mirrorWrites(
                [mirrorPlan(month30, PLAN_PERIOD_TYPE.year)],
                active({ [CALLS]: 30 }),
            ),
        ).toEqual([{ userId: 25, code: CALLS, value: 360 }]);
    });

    it('пусто и 0 — одно и то же: 0 в пустое поле не пишется, пустое — не «отличие» от 0', () => {
        const zero = mirrorPlan(
            [norm({ unit: 'month', value: 0 })],
            PLAN_PERIOD_TYPE.month,
        );

        expect(mirrorWrites([zero], active({ [CALLS]: null }))).toEqual([]);
        expect(mirrorWrites([zero], active({ [CALLS]: 0 }))).toEqual([]);
        expect(sameFieldValue(null, 0)).toBe(true);
        expect(sameFieldValue(0, 0)).toBe(true);
        expect(sameFieldValue(null, 5)).toBe(false);
    });

    it('нормы нет — поле не трогается; уволенный или не найденный — не трогается; совпадает — не пишется', () => {
        const result: PlanPeriodResult = {
            from: '2026-11-01',
            to: '2026-11-30',
            users: [
                {
                    userId: 25,
                    values: [
                        { code: CALLS, plan: 120.4 },
                        { code: OFFERS, plan: null },
                    ],
                },
                { userId: 40, values: [{ code: CALLS, plan: 10 }] },
                { userId: 77, values: [{ code: CALLS, plan: 10 }] },
            ],
        };
        const fields = [
            ...active({ [CALLS]: 120, [OFFERS]: 5 }),
            { userId: 40, active: false, values: [{ code: CALLS, value: 1 }] },
        ];

        expect(mirrorWrites([result], fields)).toEqual([]);
    });

    it('смена периода в конфиге — показатели с новым периодом', () => {
        expect(
            changedPeriodCodes(
                [{ code: CALLS, periodType: PLAN_PERIOD_TYPE.month }],
                [
                    { code: CALLS, periodType: PLAN_PERIOD_TYPE.quarter },
                    { code: SALES, periodType: PLAN_PERIOD_TYPE.month },
                ],
            ),
        ).toEqual([CALLS]);
    });
});

describe('targets/get при включённых планах — то же число, что зеркало', () => {
    it('план периода → целое (один раз в конце); нормы нет — null', () => {
        expect(mirrorFieldValue(99.6)).toBe(100);
        expect(mirrorFieldValue(0)).toBe(0);
        expect(mirrorFieldValue(null)).toBeNull();
    });

    it('сотрудники — как в запросе без повторов, показатели — все переданные; чего нет в расчёте — null', () => {
        const quarter: PlanPeriodResult = {
            from: '2026-10-01',
            to: '2026-12-31',
            users: [
                { userId: 25, values: [{ code: CALLS, plan: 89.7 }] },
                { userId: 31, values: [{ code: CALLS, plan: null }] },
            ],
        };
        const month: PlanPeriodResult = {
            from: '2026-12-01',
            to: '2026-12-31',
            users: [{ userId: 25, values: [{ code: SALES, plan: 4.2 }] }],
        };

        expect(
            normTargetsOf(
                [31, 25, 31],
                [CALLS, SALES, OFFERS],
                [quarter, month],
            ),
        ).toEqual([
            {
                userId: 31,
                values: [
                    { code: CALLS, value: null },
                    { code: SALES, value: null },
                    { code: OFFERS, value: null },
                ],
            },
            {
                userId: 25,
                values: [
                    { code: CALLS, value: 90 },
                    { code: SALES, value: 4 },
                    { code: OFFERS, value: null },
                ],
            },
        ]);
    });
});

describe('потолок integer-поля плана (2³¹ − 1)', () => {
    const INT_MAX = 2_147_483_647;
    const SUM = PLAN_INDICATOR_CODES.sales_monthly_amount;
    /** Дневная норма денег за год — больше потолка поля. */
    const year: PlanPeriodResult = {
        from: '2026-01-01',
        to: '2026-12-31',
        users: [
            {
                userId: 25,
                values: [
                    { code: SUM, plan: 3_000_000_000.4 },
                    { code: CALLS, plan: INT_MAX },
                ],
            },
            { userId: 31, values: [{ code: SUM, plan: INT_MAX + 0.6 }] },
        ],
    };
    const fields = [
        { userId: 25, active: true, values: [] },
        { userId: 31, active: false, values: [] },
    ];

    it('зеркало: значение больше потолка не пишется, остальное пишется (ровно потолок — пишется)', () => {
        expect(mirrorWrites([year], fields)).toEqual([
            { userId: 25, code: CALLS, value: INT_MAX },
        ]);
    });

    it('что не записано — для тревоги: с полями — только активным (как запись), без полей — все', () => {
        expect(mirrorOverflows([year], fields)).toEqual([
            { userId: 25, code: SUM, value: 3_000_000_000 },
        ]);
        expect(mirrorOverflows([year])).toEqual([
            { userId: 25, code: SUM, value: 3_000_000_000 },
            { userId: 31, code: SUM, value: INT_MAX + 1 },
        ]);
    });

    it('старое окно: больше потолка — пусто (такое значение окно не сохранит), остальное — по нормам', () => {
        expect(normTargetsOf([25], [SUM, CALLS], [year])).toEqual([
            {
                userId: 25,
                values: [
                    { code: SUM, value: null },
                    { code: CALLS, value: INT_MAX },
                ],
            },
        ]);
    });
});
