import {
    DAY_STORE_TOP_UP_PLAN,
    lastAttemptFailed,
    topUpPlan,
} from '../day-store-top-up-plan.util';

const NOW = new Date('2026-12-16T06:44:33Z');
const ago = (minutes: number): Date =>
    new Date(NOW.getTime() - minutes * 60_000);

describe('решение отчёта о дочитке', () => {
    it.each([
        ['удачная 1 мин назад', ago(1), null, DAY_STORE_TOP_UP_PLAN.trust],
        [
            'удачная 5 мин 1 с назад',
            new Date(ago(5).getTime() - 1_000),
            null,
            DAY_STORE_TOP_UP_PLAN.trustAndRefresh,
        ],
        [
            'удачная ровно 15 мин назад',
            ago(15),
            null,
            DAY_STORE_TOP_UP_PLAN.trustAndRefresh,
        ],
        [
            'удачная 15 мин 1 с назад',
            new Date(ago(15).getTime() - 1_000),
            null,
            DAY_STORE_TOP_UP_PLAN.wait,
        ],
        ['удачной сегодня не было', null, null, DAY_STORE_TOP_UP_PLAN.wait],
        [
            'неудача новее удачной, 2 мин назад',
            ago(4),
            ago(2),
            DAY_STORE_TOP_UP_PLAN.failed,
        ],
        [
            'неудача новее удачной, 8 мин назад',
            ago(12),
            ago(8),
            DAY_STORE_TOP_UP_PLAN.wait,
        ],
        ['неудача старше удачной', ago(1), ago(3), DAY_STORE_TOP_UP_PLAN.trust],
        [
            'только неудача 2 мин назад',
            null,
            ago(2),
            DAY_STORE_TOP_UP_PLAN.failed,
        ],
    ])('%s → %s', (_title, success, failure, plan) => {
        expect(topUpPlan({ success, failure }, NOW)).toBe(plan);
    });

    it('последняя попытка неудачна: неудача новее удачной или удачной нет', () => {
        expect(lastAttemptFailed({ success: ago(5), failure: ago(2) })).toBe(
            true,
        );
        expect(lastAttemptFailed({ success: null, failure: ago(2) })).toBe(
            true,
        );
        expect(lastAttemptFailed({ success: ago(2), failure: ago(5) })).toBe(
            false,
        );
        expect(lastAttemptFailed({ success: null, failure: null })).toBe(false);
    });
});
