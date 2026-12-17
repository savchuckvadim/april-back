import {
    PLAN_INDICATOR_CODES,
    PLAN_INDICATORS,
    PLAN_PERIOD_TYPE,
} from '../constants/plan-indicators.const';
import {
    isPlanCodeVisible,
    visiblePlanCatalog,
    visiblePlansConfig,
} from '../domain/visible-plan-indicators.util';
import type { PlansConfigDto } from '../dto/plans-config.dto';

/**
 * «Звонки по решению» есть у портала только при отдельных колонках звонков
 * по решению (report_view_decision_calls), «Взято в работу» и «На решение»
 * — при своих колонках (report_view_taken_to_work / sent_to_decision): без
 * них нет колонки факта.
 */
const OFF = { dueEnabled: false, decisionCallsEnabled: false };
const ON = {
    dueEnabled: false,
    decisionCallsEnabled: true,
    takenToWorkEnabled: true,
    sentToDecisionEnabled: true,
};

describe('видимость плановых показателей', () => {
    it('выключено — «Звонков по решению», «Взято в работу» и «На решение» в каталоге нет, остальные есть', () => {
        const codes = visiblePlanCatalog(OFF).map(item => item.code);
        expect(codes).not.toContain(PLAN_INDICATOR_CODES.decision_calls);
        expect(codes).not.toContain(PLAN_INDICATOR_CODES.taken_to_work);
        expect(codes).not.toContain(PLAN_INDICATOR_CODES.sent_to_decision);
        expect(codes).toHaveLength(PLAN_INDICATORS.length - 3);
    });

    it('«Взято в работу» и «На решение» — каждый за своей настройкой; факт — колонка признака отчёта', () => {
        const taken = visiblePlanCatalog({ takenToWorkEnabled: true });
        const decision = visiblePlanCatalog({ sentToDecisionEnabled: true });

        expect(
            taken.find(
                item => item.code === PLAN_INDICATOR_CODES.taken_to_work,
            ),
        ).toEqual(
            expect.objectContaining({
                factSource: 'kpi',
                factKey: 'taken_to_work',
                unit: 'count',
                defaultName: 'Взято в работу',
            }),
        );
        expect(taken.map(item => item.code)).not.toContain(
            PLAN_INDICATOR_CODES.sent_to_decision,
        );
        expect(
            decision.find(
                item => item.code === PLAN_INDICATOR_CODES.sent_to_decision,
            ),
        ).toEqual(
            expect.objectContaining({
                factKey: 'sent_to_decision',
                defaultName: 'На решение',
            }),
        );
    });

    it('включено — каталог полный; служебного признака в ответе нет', () => {
        const catalog = visiblePlanCatalog(ON);
        expect(catalog).toHaveLength(PLAN_INDICATORS.length);
        expect(catalog.some(item => 'requiresView' in item)).toBe(false);
    });

    it('чужой код не виден никогда', () => {
        expect(isPlanCodeVisible('no_such_indicator', ON)).toBe(false);
        expect(isPlanCodeVisible(PLAN_INDICATOR_CODES.calls_done, OFF)).toBe(
            true,
        );
    });

    it('конфиг без скрытых показателей', () => {
        const item = (code: string) => ({
            code,
            enabled: true,
            customName: null,
            periodType: PLAN_PERIOD_TYPE.month,
        });
        const config = {
            version: 1,
            indicators: [
                item(PLAN_INDICATOR_CODES.calls_done),
                item(PLAN_INDICATOR_CODES.decision_calls),
            ],
        } as PlansConfigDto;

        expect(
            visiblePlansConfig(config, OFF).indicators.map(i => i.code),
        ).toEqual([PLAN_INDICATOR_CODES.calls_done]);
        expect(visiblePlansConfig(config, ON).indicators).toHaveLength(2);
    });
});
