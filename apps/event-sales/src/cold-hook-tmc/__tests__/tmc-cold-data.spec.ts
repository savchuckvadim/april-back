import {
    EnumColdCallEntityType,
    EnumColdCallForce,
    EnumColdCallIsTmc,
} from '../../cold-hook-v2/dto/cold.dto';
import { ColdCallMissingField } from '../../cold-hook-v2/lib/cold-call-intent';
import { IColdCallData } from '../../cold-hook-v2/type/cold-hook-silence.interface';
import { resolveTmcColdData } from '../lib/tmc-cold-data';
import { fakePortal } from './fixtures/fake-portal';

const CARD = {
    TITLE: 'ООО Ромашка',
    UF_CRM_OP_TMC_XO_RESPONSIBLE: '611',
    UF_CRM_OP_TMC_XO_CREATED: '201',
    UF_CRM_OP_TMC_XO_DATE: '12.01.2027 11:00:00',
    UF_CRM_OP_TMC_XO_NAME: 'Январский список',
    UF_CRM_OP_TMC_XO_IS_FORCE: '1',
    // Поля обзвона отдела продаж: не должны попасть в обзвон ТМЦ.
    UF_CRM_XO_RESPONSIBLE: '5',
};

const resolve = (
    hook: Partial<IColdCallData>,
    row: Record<string, unknown> = CARD,
) =>
    resolveTmcColdData({
        hook: {
            entityType: EnumColdCallEntityType.COMPANY,
            entityId: '7',
            isTmc: EnumColdCallIsTmc.Y,
            ...hook,
        },
        row,
        entity: 'company',
        portal: fakePortal(),
    });

describe('данные обзвона ТМЦ', () => {
    it('в адресе только карточка (досылка): всё берётся из полей ТМЦ', () => {
        expect(resolve({}).data).toMatchObject({
            responsible: '611',
            created: '201',
            deadline: '12.01.2027 11:00:00',
            name: 'Январский список',
            force: EnumColdCallForce.Y,
        });
    });

    it('адрес главнее карточки', () => {
        expect(
            resolve({ responsible: '215', force: EnumColdCallForce.N }).data,
        ).toMatchObject({ responsible: '215', force: EnumColdCallForce.N });
    });

    it('ответственный из полей отдела продаж не берётся', () => {
        const result = resolve({}, { UF_CRM_XO_RESPONSIBLE: '5' });
        expect(result.data).toBeNull();
        const missing: ColdCallMissingField[] = result.missing;
        expect(missing.map(item => item.fieldCode)).toEqual([
            'op_tmc_xo_responsible',
            'op_tmc_xo_date',
        ]);
    });

    it('без названия и постановщика — название карточки и сам ответственный', () => {
        expect(
            resolve(
                { responsible: '611', deadline: '12.01.2027 11:00:00' },
                { TITLE: 'ООО Ромашка' },
            ).data,
        ).toMatchObject({
            name: 'ООО Ромашка',
            created: '611',
            force: EnumColdCallForce.N,
        });
    });
});
