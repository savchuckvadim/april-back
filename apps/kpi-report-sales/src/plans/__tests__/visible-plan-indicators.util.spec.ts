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
 * по решению (report_view_decision_calls): без них нет колонки факта.
 */
const OFF = { dueEnabled: false, decisionCallsEnabled: false };
const ON = { dueEnabled: false, decisionCallsEnabled: true };

describe('видимость плановых показателей', () => {
    it('выключено — «Звонков по решению» в каталоге нет, остальные есть', () => {
        const codes = visiblePlanCatalog(OFF).map(item => item.code);
        expect(codes).not.toContain(PLAN_INDICATOR_CODES.decision_calls);
        expect(codes).toHaveLength(PLAN_INDICATORS.length - 1);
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
