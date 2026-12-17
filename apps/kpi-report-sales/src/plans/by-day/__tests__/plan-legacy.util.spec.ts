import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
    type PlanPeriodType,
} from '../../constants/plan-indicators.const';
import { planForRange } from '../../domain/plan-period.util';
import { PLAN_NORMS_BEGINNING } from '../constants/plan-days.const';
import { calcPlanPeriod } from '../domain/plan-day-calc.util';
import type { PlanNormRecord } from '../domain/plan-days.types';
import {
    legacyCommonValues,
    legacyMigratedUsers,
    legacyNormDrafts,
    legacyOutOfRange,
    periodTypeOf,
} from '../domain/plan-legacy.util';

const CALLS = PLAN_INDICATOR_CODES.calls_done;
const SALES = PLAN_INDICATOR_CODES.sales_count;

const config = (periodType: PlanPeriodType) => [
    { code: CALLS, periodType },
    { code: SALES, periodType: PLAN_PERIOD_TYPE.month },
];

/** Праздники РФ «день.месяц», как у графика по умолчанию. */
const RU_CALENDAR = {
    weekHolidays: [0, 6],
    yearHolidays: new Set([
        '1.1',
        '2.1',
        '7.1',
        '23.2',
        '8.3',
        '1.5',
        '9.5',
        '12.6',
        '4.11',
    ]),
};

/** Нормы переноса → записи расчёта. */
function asRecords(
    drafts: ReturnType<typeof legacyNormDrafts>,
): PlanNormRecord[] {
    return drafts.map((draft, index) => ({
        ...draft,
        id: `legacy-${index}`,
        createdAt: 1,
    }));
}

function monthPlan(
    norms: PlanNormRecord[],
    from: string,
    to: string,
    userId = 25,
): number | null {
    return calcPlanPeriod({
        userIds: [userId],
        codes: [CALLS],
        from,
        to,
        data: { norms, days: [], overrides: [] },
        calendar: RU_CALENDAR,
    }).users[0].values[0].plan;
}

describe('первый перенос полей пользователя в нормы', () => {
    it('значение поля → личная месячная норма «действует всегда» со ставкой прежнего счёта', () => {
        const drafts = legacyNormDrafts(
            [
                {
                    userId: 25,
                    values: [
                        { code: CALLS, value: 300 },
                        { code: SALES, value: 6 },
                    ],
                },
            ],
            config(PLAN_PERIOD_TYPE.quarter),
            1,
        );
        expect(drafts).toEqual([
            {
                userId: 25,
                code: CALLS,
                unit: 'month',
                value: 100,
                validFrom: PLAN_NORMS_BEGINNING,
                createdBy: 1,
            },
            {
                userId: 25,
                code: SALES,
                unit: 'month',
                value: 6,
                validFrom: PLAN_NORMS_BEGINNING,
                createdBy: 1,
            },
        ]);
    });

    it('пусто, ноль и меньше нуля — плана не было, нормы нет', () => {
        const drafts = legacyNormDrafts(
            [
                {
                    userId: 25,
                    values: [
                        { code: CALLS, value: null },
                        { code: SALES, value: 0 },
                        { code: PLAN_INDICATOR_CODES.offers_sent, value: -3 },
                    ],
                },
            ],
            config(PLAN_PERIOD_TYPE.month),
            null,
        );
        expect(drafts).toEqual([]);
    });

    it.each([
        [PLAN_PERIOD_TYPE.month, 120, '2026-12-01', '2026-12-31'],
        [PLAN_PERIOD_TYPE.month, 77, '2026-02-01', '2026-02-28'],
        [PLAN_PERIOD_TYPE.quarter, 100, '2026-11-01', '2026-11-30'],
        [PLAN_PERIOD_TYPE.year, 1000, '2026-05-01', '2026-05-31'],
        [PLAN_PERIOD_TYPE.year, 1200, '2025-01-01', '2025-01-31'],
    ])(
        'месяц без отсутствий после переноса = прежний месячный план (%s, %d, %s)',
        (periodType, value, from, to) => {
            const norms = asRecords(
                legacyNormDrafts(
                    [{ userId: 25, values: [{ code: CALLS, value }] }],
                    config(periodType),
                    null,
                ),
            );
            expect(monthPlan(norms, from, to)).toBe(
                planForRange(value, periodType, from, to),
            );
        },
    );

    it('неполный период: новый счёт по рабочим дням, прежний — по календарным (ожидаемое отличие)', () => {
        const norms = asRecords(
            legacyNormDrafts(
                [{ userId: 25, values: [{ code: CALLS, value: 230 }] }],
                config(PLAN_PERIOD_TYPE.month),
                null,
            ),
        );
        // 7–13 декабря 2026: 5 рабочих дней из 23 против 7 календарных из 31.
        expect(monthPlan(norms, '2026-12-07', '2026-12-13')).toBe(50);
        expect(
            planForRange(
                230,
                PLAN_PERIOD_TYPE.month,
                '2026-12-07',
                '2026-12-13',
            ),
        ).toBe(51.94);
    });

    it('только личные нормы: одинаковое значение у всех — всё равно личные, общей нормы нет', () => {
        const drafts = legacyNormDrafts(
            [
                { userId: 25, values: [{ code: CALLS, value: 300 }] },
                { userId: 31, values: [{ code: CALLS, value: 300 }] },
            ],
            config(PLAN_PERIOD_TYPE.month),
            null,
        );
        expect(drafts).toEqual([
            expect.objectContaining({ userId: 25, code: CALLS, value: 300 }),
            expect.objectContaining({ userId: 31, code: CALLS, value: 300 }),
        ]);
        expect(drafts.some(draft => draft.userId === null)).toBe(false);
    });

    it('ростер: у всех одно значение — одна общая норма «всегда» первой, личных у них нет; план месяца прежний', () => {
        const users = [
            { userId: 25, values: [{ code: CALLS, value: 300 }] },
            { userId: 31, values: [{ code: CALLS, value: 300 }] },
        ];
        const drafts = legacyNormDrafts(
            users,
            config(PLAN_PERIOD_TYPE.month),
            447,
            [25, 31],
        );

        expect(drafts).toEqual([
            {
                userId: null,
                code: CALLS,
                unit: 'month',
                value: 300,
                validFrom: PLAN_NORMS_BEGINNING,
                createdBy: 447,
            },
        ]);
        const norms = asRecords(drafts);
        expect(monthPlan(norms, '2026-12-01', '2026-12-31', 25)).toBe(300);
        expect(monthPlan(norms, '2025-03-01', '2025-03-31', 31)).toBe(300);
    });

    it('ростер: хоть у одного пусто или другое — только личные по этому показателю; по другому показателю, где у всех одно, — общая', () => {
        const users = [
            {
                userId: 25,
                values: [
                    { code: CALLS, value: 300 },
                    { code: SALES, value: 5 },
                ],
            },
            {
                userId: 31,
                values: [
                    { code: CALLS, value: null },
                    { code: SALES, value: 5 },
                ],
            },
        ];
        const drafts = legacyNormDrafts(
            users,
            config(PLAN_PERIOD_TYPE.month),
            null,
            [25, 31],
        );

        expect(
            drafts.map(draft => [draft.userId, draft.code, draft.value]),
        ).toEqual([
            [null, SALES, 5],
            [25, CALLS, 300],
        ]);
    });

    it('ростер: сотрудника из ростера нет среди полей (всё пусто) — общей нет; другое значение — общей нет', () => {
        const users = [
            { userId: 25, values: [{ code: CALLS, value: 300 }] },
            { userId: 31, values: [{ code: CALLS, value: 200 }] },
        ];

        expect(legacyCommonValues(users, [25, 40]).size).toBe(0);
        expect(legacyCommonValues(users, [25, 31]).size).toBe(0);
        expect(legacyCommonValues(users, []).size).toBe(0);
        expect([...legacyCommonValues(users, [25])]).toEqual([[CALLS, 300]]);
    });

    it('двое со 100, десять с пустым полем — 2 личные нормы; у десяти плана нет ни в одном месяце', () => {
        const empty = Array.from({ length: 10 }, (_, index) => ({
            userId: 100 + index,
            values: [{ code: CALLS, value: null }],
        }));
        const users = [
            { userId: 25, values: [{ code: CALLS, value: 100 }] },
            { userId: 31, values: [{ code: CALLS, value: 100 }] },
            ...empty,
        ];
        const drafts = legacyNormDrafts(
            users,
            config(PLAN_PERIOD_TYPE.month),
            null,
        );

        expect(drafts).toHaveLength(2);
        expect(drafts.map(draft => draft.userId)).toEqual([25, 31]);
        expect(legacyMigratedUsers(users)).toBe(2);
        const norms = asRecords(drafts);
        expect(monthPlan(norms, '2026-12-01', '2026-12-31', 25)).toBe(100);
        for (const { userId } of empty) {
            expect(
                monthPlan(norms, '2026-12-01', '2026-12-31', userId),
            ).toBeNull();
            expect(
                monthPlan(norms, '2025-03-01', '2025-03-31', userId),
            ).toBeNull();
        }
    });

    it('период показателя не задан в конфиге — месяц', () => {
        expect(periodTypeOf([], CALLS)).toBe(PLAN_PERIOD_TYPE.month);
    });

    it('значение или сотрудник вне integer-поля (больше 2 147 483 647) — перенос пропускает, считает для warn', () => {
        const users = [
            {
                userId: 25,
                values: [
                    { code: CALLS, value: 2_147_483_648 },
                    { code: SALES, value: 2_147_483_647 },
                ],
            },
            { userId: 2_147_483_648, values: [{ code: CALLS, value: 10 }] },
        ];

        const drafts = legacyNormDrafts(
            users,
            config(PLAN_PERIOD_TYPE.month),
            null,
        );

        expect(drafts).toEqual([
            expect.objectContaining({ userId: 25, code: SALES }),
        ]);
        expect(legacyOutOfRange(users)).toBe(2);
        expect(legacyMigratedUsers(users)).toBe(1);
    });
});
