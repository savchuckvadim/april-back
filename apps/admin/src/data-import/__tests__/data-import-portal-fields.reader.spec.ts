import type { PBXService } from '@lib/pbx';
import { DataImportPortalFieldsReader } from '../services/data-import-portal-fields.reader';
import { DOMAIN, stringField } from './data-import-fields.fixtures';

function setup() {
    const bitrix = {
        api: {
            call: jest.fn().mockImplementation((method: string) =>
                Promise.resolve({
                    result:
                        method === 'crm.contact.fields'
                            ? { UF_CRM_OP_IMPORT_AMOUNT: stringField('Сумма') }
                            : {
                                  UF_CRM_OP_IMPORT_REGION:
                                      stringField('Регион'),
                              },
                }),
            ),
        },
    };
    const PortalModel = {
        getCompanyFieldByCode: (code: string) =>
            code === 'op_import_region'
                ? { bitrixId: 'OP_IMPORT_REGION' }
                : undefined,
        getContactField: (code: string) =>
            code === 'op_import_amount'
                ? { bitrixId: 'OP_IMPORT_AMOUNT' }
                : undefined,
        getFieldBitrixId: (field: { bitrixId: string }) =>
            `UF_CRM_${field.bitrixId}`,
    };
    const pbx = {
        init: jest.fn().mockResolvedValue({ bitrix, PortalModel }),
        initFresh: jest.fn().mockResolvedValue({ bitrix, PortalModel }),
        forgetCachedPortal: jest.fn(),
    };
    const reader = new DataImportPortalFieldsReader(
        pbx as unknown as PBXService,
    );
    return { bitrix, pbx, reader };
}

describe('DataImportPortalFieldsReader', () => {
    it('поля компании и контакта по запросу и модель портала из кэша', async () => {
        const { bitrix, pbx, reader } = setup();

        const fields = await reader.read(DOMAIN);

        expect(pbx.init).toHaveBeenCalledWith(DOMAIN);
        expect(pbx.forgetCachedPortal).not.toHaveBeenCalled();
        expect(bitrix.api.call).toHaveBeenCalledWith('crm.company.fields', {});
        expect(bitrix.api.call).toHaveBeenCalledWith('crm.contact.fields', {});
        expect(Object.keys(fields.live.company)).toEqual([
            'UF_CRM_OP_IMPORT_REGION',
        ]);
        expect(Object.keys(fields.live.contact)).toEqual([
            'UF_CRM_OP_IMPORT_AMOUNT',
        ]);
        expect(fields.modelFieldName('company', 'op_import_region')).toBe(
            'UF_CRM_OP_IMPORT_REGION',
        );
        expect(fields.modelFieldName('contact', 'op_import_amount')).toBe(
            'UF_CRM_OP_IMPORT_AMOUNT',
        );
        // Поле есть только у одной сущности — у другой его нет.
        expect(fields.modelFieldName('contact', 'op_import_region')).toBeNull();
        expect(fields.modelFieldName('company', 'op_inn')).toBeNull();
    });

    it('fresh — модель портала мимо кэшей процесса и Redis', async () => {
        const { pbx, reader } = setup();

        await reader.read(DOMAIN, true);

        expect(pbx.forgetCachedPortal).toHaveBeenCalledWith(DOMAIN);
        expect(pbx.initFresh).toHaveBeenCalledWith(DOMAIN);
        expect(pbx.init).not.toHaveBeenCalled();
    });
});
