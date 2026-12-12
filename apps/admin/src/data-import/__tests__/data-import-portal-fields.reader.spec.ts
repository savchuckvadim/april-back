import type { PBXService } from '@lib/pbx';
import { DataImportPortalFieldsReader } from '../services/data-import-portal-fields.reader';
import { DOMAIN, stringField } from './data-import-fields.fixtures';

function setup() {
    const bitrix = {
        api: {
            call: jest.fn().mockResolvedValue({
                result: { UF_CRM_OP_IMPORT_REGION: stringField('Регион') },
            }),
        },
    };
    const PortalModel = {
        getCompanyFieldByCode: (code: string) =>
            code === 'op_import_region'
                ? { bitrixId: 'OP_IMPORT_REGION' }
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
    it('поля компании одним запросом и модель портала из кэша', async () => {
        const { bitrix, pbx, reader } = setup();

        const fields = await reader.read(DOMAIN);

        expect(pbx.init).toHaveBeenCalledWith(DOMAIN);
        expect(pbx.forgetCachedPortal).not.toHaveBeenCalled();
        expect(bitrix.api.call).toHaveBeenCalledWith('crm.company.fields', {});
        expect(Object.keys(fields.live)).toEqual(['UF_CRM_OP_IMPORT_REGION']);
        expect(fields.modelFieldName('op_import_region')).toBe(
            'UF_CRM_OP_IMPORT_REGION',
        );
        expect(fields.modelFieldName('op_inn')).toBeNull();
    });

    it('fresh — модель портала мимо кэшей процесса и Redis', async () => {
        const { pbx, reader } = setup();

        await reader.read(DOMAIN, true);

        expect(pbx.forgetCachedPortal).toHaveBeenCalledWith(DOMAIN);
        expect(pbx.initFresh).toHaveBeenCalledWith(DOMAIN);
        expect(pbx.init).not.toHaveBeenCalled();
    });
});
