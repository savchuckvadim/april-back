import {
    PbxSmartItemFieldsService,
    SmartItemFields,
} from '@lib/portal-lib/pbx/smart-item-fields';
import {
    DOMAIN,
    servicePortal,
} from '../../service-deals/__tests__/helpers/service-funnel.fixture';
import { ActSmartResolver } from '../services/smart/act-smart.resolver';
import { findActSmartFields } from '../services/smart/utils/act-smart-fields.util';

const field = (upperName: string, key: string) => ({
    upperName,
    key,
    type: 'date',
    isMultiple: false,
    title: upperName,
    items: [],
});

/** Поля акта на gsr: номер смарта — 13. */
const GSR_FIELDS: SmartItemFields = {
    entityTypeId: 1044,
    byNormalizedName: {
        ufcrm13comment: field('UF_CRM_13_COMMENT', 'ufCrm13Comment'),
        ufcrm13periodfrom: field('UF_CRM_13_PERIOD_FROM', 'ufCrm13PeriodFrom'),
        ufcrm13periodto: field('UF_CRM_13_PERIOD_TO', 'ufCrm13PeriodTo'),
        ufcrm13productcount: field(
            'UF_CRM_13_PRODUCT_COUNT',
            'ufCrm13ProductCount',
        ),
    },
};

describe('смарт-процесс актов портала', () => {
    it('на gsr — те же имена полей, что были прописаны в коде', () => {
        expect(findActSmartFields(GSR_FIELDS)).toEqual({
            from: 'ufCrm13PeriodFrom',
            to: 'ufCrm13PeriodTo',
            quantity: 'ufCrm13ProductCount',
        });
    });

    it('поля не прочитались — ошибка, следующее задание прочитает их заново', async () => {
        const invalidate = jest.fn();
        const resolver = new ActSmartResolver({
            resolveFields: () => Promise.resolve(null),
            invalidate,
        } as unknown as PbxSmartItemFieldsService);
        await expect(resolver.resolve(DOMAIN, servicePortal())).rejects.toThrow(
            'не удалось прочитать поля',
        );
        expect(invalidate).toHaveBeenCalledWith(DOMAIN);
    });
});
