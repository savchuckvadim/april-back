import { BitrixService } from '@lib/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { InitSupplyDto } from '../dto/init-supply.dto';
import { InitSupplyRpaCrmFieldsService } from '../services/rpa-fields/crm-fields.service';

const CONTACTS_FIELD = 'UF_RPA_CONTACTS';

const portalModel = {
    getRpaFieldBitrixIdByCode: (_rpa: string, code: string) =>
        code === 'rpa_crm_contacts' ? CONTACTS_FIELD : `UF_${code}`,
} as unknown as PortalModel;

const bitrix = {
    lead: { all: jest.fn().mockResolvedValue([]) },
} as unknown as BitrixService;

const dtoOf = (): InitSupplyDto =>
    Object.assign(new InitSupplyDto(), {
        domain: 'gsr.bitrix24.ru',
        dealId: 35018,
        companyId: 32442,
        userId: 12,
        bxContacts: [{ ID: '20' }, { ID: '21' }],
    });

describe('InitSupplyRpaCrmFieldsService: поле контактов заявки', () => {
    const service = new InitSupplyRpaCrmFieldsService();

    it('полный список контактов клиента идёт в поле строками, в своём порядке', async () => {
        const fields = await service.get(
            dtoOf(),
            portalModel,
            bitrix,
            [21, 7, 20, 9],
        );

        expect(fields[CONTACTS_FIELD as never]).toEqual(['21', '7', '20', '9']);
    });

    it('список не передан: в поле контакты формы, как было раньше', async () => {
        const fields = await service.get(dtoOf(), portalModel, bitrix);

        expect(fields[CONTACTS_FIELD as never]).toEqual(['20', '21']);
    });

    it('пустой собранный список пишется пустым: форма его не подменяет', async () => {
        const fields = await service.get(dtoOf(), portalModel, bitrix, []);

        expect(fields[CONTACTS_FIELD as never]).toEqual([]);
    });
});
