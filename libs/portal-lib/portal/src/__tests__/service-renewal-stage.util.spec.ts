import { resolveServiceStageCode } from '../lib/service-renewal-stage.util';
import { PortalDealServiceStageCodeEnum } from '../services/types/deals/portal.deal.type';

describe('resolveServiceStageCode', () => {
    it.each([
        [-5, PortalDealServiceStageCodeEnum.reg_two_weeks],
        [13, PortalDealServiceStageCodeEnum.reg_two_weeks],
        [14, PortalDealServiceStageCodeEnum.reg_one],
        [29, PortalDealServiceStageCodeEnum.reg_one],
        [30, PortalDealServiceStageCodeEnum.reg_three],
        [90, PortalDealServiceStageCodeEnum.reg_three],
        [91, PortalDealServiceStageCodeEnum.reg_six],
        [181, PortalDealServiceStageCodeEnum.reg_six],
        [182, PortalDealServiceStageCodeEnum.in_work],
        [400, PortalDealServiceStageCodeEnum.in_work],
    ])('%s дней → %s', (days, expected) => {
        expect(resolveServiceStageCode(days)).toBe(expected);
    });

    it('без даты — «в работе», нейтральный вход в воронку', () => {
        expect(resolveServiceStageCode(null)).toBe(
            PortalDealServiceStageCodeEnum.in_work,
        );
    });
});
