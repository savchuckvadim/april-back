import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
} from '../../plans/constants/plan-indicators.const';
import {
    buildPlanTargets,
    planForPeriod,
} from '../domain/assembler/plan-targets.assembler';
import { buildOwnerReportCrmFacts } from '../owner-report/owner-report-crm.util';
import { toDayPlanTargets } from '../domain/loaders/plans.loader';
import type { AiPlansResult } from '../domain/loaders/plans.types';
import {
    comparablePlanTarget,
    isMonthlyPlanSnapshot,
} from '../domain/use-cases/plans-snapshot-monthly.util';

const PERIOD = { from: '2026-12-01', to: '2026-12-14' };
const CONFIG = [
    {
        code: PLAN_INDICATOR_CODES.presentations_done,
        enabled: true,
        customName: null,
        periodType: PLAN_PERIOD_TYPE.quarter,
    },
    {
        code: PLAN_INDICATOR_CODES.sales_monthly_amount,
        enabled: true,
        customName: null,
        periodType: PLAN_PERIOD_TYPE.month,
    },
];

describe('AI-аналитика и планы по дням', () => {
    it('поле пользователя пересчитывается на период, готовый план по дням — как есть', () => {
        expect(
            planForPeriod(
                90,
                PLAN_PERIOD_TYPE.quarter,
                '2026-12-01',
                '2026-12-31',
            ),
        ).toBe(30);
        expect(
            planForPeriod(
                12.5,
                PLAN_PERIOD_TYPE.quarter,
                PERIOD.from,
                PERIOD.to,
                PERIOD,
            ),
        ).toBe(12.5);
        expect(
            planForPeriod(
                0,
                PLAN_PERIOD_TYPE.month,
                PERIOD.from,
                PERIOD.to,
                PERIOD,
            ),
        ).toBeNull();
    });

    it('готовый план чужого периода не пересчитывается — плана нет', () => {
        expect(
            planForPeriod(
                12.5,
                PLAN_PERIOD_TYPE.month,
                '2026-12-01',
                '2026-12-31',
                PERIOD,
            ),
        ).toBeNull();
    });

    it('строка обзора: план периода по дням идёт в ячейку без пересчёта по periodType', () => {
        const row = toDayPlanTargets(
            25,
            {
                userId: 25,
                values: [
                    {
                        code: PLAN_INDICATOR_CODES.presentations_done,
                        plan: 7.333333,
                    },
                ],
            },
            CONFIG,
            PERIOD,
        );
        const [cell] = buildPlanTargets({
            config: CONFIG,
            targets: row.targets,
            counters: { presentation_done: 5 },
            finance: undefined,
            from: PERIOD.from,
            to: PERIOD.to,
            planPeriod: row.planPeriod,
        });

        expect(cell).toMatchObject({ target: 7.33, plan: 7.33, fact: 5 });
    });

    it('отчёт собственнику: план «Месячная сумма продаж» за период — готовый план по дням', () => {
        const plans: AiPlansResult = {
            managerIds: [25],
            fromCache: false,
            ok: true,
            error: null,
            config: CONFIG,
            managers: [
                toDayPlanTargets(
                    25,
                    {
                        userId: 25,
                        values: [
                            {
                                code: PLAN_INDICATOR_CODES.sales_monthly_amount,
                                plan: 450000,
                            },
                        ],
                    },
                    CONFIG,
                    PERIOD,
                ),
            ],
        };

        const facts = buildOwnerReportCrmFacts({
            kpi: null,
            finance: {
                managers: [],
            } as never,
            plans,
            from: PERIOD.from,
            to: PERIOD.to,
            managerIds: ['25'],
        });

        expect(facts?.byManager['25'].plan).toBe(450000);
    });
});

describe('санити «план = пожелание» и планы по дням', () => {
    it('месячные цели (планы по дням) — старые снимки приводятся к месячной ставке, свои — как есть', () => {
        expect(
            comparablePlanTarget(30, false, true, PLAN_PERIOD_TYPE.quarter),
        ).toBe(10);
        expect(
            comparablePlanTarget(10, true, true, PLAN_PERIOD_TYPE.quarter),
        ).toBe(10);
        expect(
            comparablePlanTarget(null, false, true, PLAN_PERIOD_TYPE.quarter),
        ).toBeNull();
    });

    it('планы по дням выключены — всё как раньше (без пересчёта)', () => {
        expect(
            comparablePlanTarget(30, false, false, PLAN_PERIOD_TYPE.quarter),
        ).toBe(30);
    });

    it('снимок с месячными целями распознаётся по отметке', () => {
        expect(isMonthlyPlanSnapshot({ targetsMonthly: true })).toBe(true);
        expect(isMonthlyPlanSnapshot({ managers: [] })).toBe(false);
        expect(isMonthlyPlanSnapshot(null)).toBe(false);
    });
});
