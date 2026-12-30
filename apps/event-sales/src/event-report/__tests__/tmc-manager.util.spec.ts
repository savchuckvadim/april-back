import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { tmcManagerIdOf } from '../services/deal/tmc-manager.util';

/**
 * Чья заявка ТМЦ: поле «Менеджер ТМЦ» важнее ответственного — согласование
 * заявок с 06.11 по выпуск исправления переписывало ответственного.
 */
const portalWith = (bitrixId?: string): PortalModel =>
    ({
        getEntityFieldByCode: (_entity: string, code: string) =>
            code === 'manager_tmc' && bitrixId ? { bitrixId } : undefined,
    }) as unknown as PortalModel;

const portal = portalWith('MANAGER_TMC');

describe('tmcManagerIdOf', () => {
    it('поле «Менеджер ТМЦ» важнее ответственного', () => {
        expect(
            tmcManagerIdOf(portal, {
                ASSIGNED_BY_ID: '35',
                UF_CRM_MANAGER_TMC: '611',
            } as never),
        ).toBe(611);
    });

    it.each([[''], ['0'], [null], [undefined], [false]])(
        'поле пустое (%p) — ответственный сделки',
        value => {
            expect(
                tmcManagerIdOf(portal, {
                    ASSIGNED_BY_ID: '611',
                    UF_CRM_MANAGER_TMC: value,
                } as never),
            ).toBe(611);
        },
    );

    it('поля на портале нет — ответственный сделки', () => {
        expect(
            tmcManagerIdOf(portalWith(), {
                ASSIGNED_BY_ID: '611',
                UF_CRM_MANAGER_TMC: '99',
            } as never),
        ).toBe(611);
    });

    it('назван сам менеджер ОП — сотрудник ТМЦ неизвестен', () => {
        const deal = { ASSIGNED_BY_ID: '35' } as never;
        expect(tmcManagerIdOf(portal, deal, 35)).toBeNull();
        expect(tmcManagerIdOf(portal, deal, 7)).toBe(35);
    });

    it('сделки нет или она без ответственного — null', () => {
        expect(tmcManagerIdOf(portal, null)).toBeNull();
        expect(tmcManagerIdOf(portal, undefined)).toBeNull();
        expect(tmcManagerIdOf(portal, { ASSIGNED_BY_ID: '0' })).toBeNull();
    });
});
