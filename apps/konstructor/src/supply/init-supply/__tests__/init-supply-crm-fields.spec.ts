import { Logger } from '@nestjs/common';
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

describe('InitSupplyRpaCrmFieldsService: менеджеры заявки', () => {
    const service = new InitSupplyRpaCrmFieldsService();

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    const bitrixWithDeal = (get: jest.Mock) =>
        ({
            lead: { all: jest.fn().mockResolvedValue([]) },
            deal: { get },
        }) as unknown as BitrixService;

    it('менеджер ОП — ответственный сделки, из которой запущена заявка', async () => {
        const get = jest
            .fn()
            .mockResolvedValue({
                result: { ID: '35018', ASSIGNED_BY_ID: '501' },
            });

        const fields = await service.get(
            dtoOf(),
            portalModel,
            bitrixWithDeal(get),
        );

        expect(get).toHaveBeenCalledWith(35018, ['ID', 'ASSIGNED_BY_ID']);
        expect(fields['UF_manager_op' as never]).toBe(501);
    });

    it('новая заявка: менеджер ОС по умолчанию — запустивший, как раньше', async () => {
        const get = jest
            .fn()
            .mockResolvedValue({ result: { ASSIGNED_BY_ID: '501' } });

        const fields = await service.get(
            dtoOf(),
            portalModel,
            bitrixWithDeal(get),
        );

        // пустое поле отдало бы сервисную сделку пользователю 1 (init-deal)
        expect(fields['UF_manager_os' as never]).toBe(12);
        expect(fields['UF_manager_op' as never]).toBe(501);
    });

    it('обновление заявки: менеджера ОС нет в запросе, назначенный в заявке не стирается', async () => {
        const get = jest
            .fn()
            .mockResolvedValue({ result: { ASSIGNED_BY_ID: '501' } });

        const fields = await service.get(
            Object.assign(dtoOf(), { rpa_id: 77 }),
            portalModel,
            bitrixWithDeal(get),
        );

        expect(fields).not.toHaveProperty('UF_manager_os');
        expect(fields['UF_manager_op' as never]).toBe(501);
    });

    it('без сделки менеджер ОП — открывший конструктор, сделку не читаем', async () => {
        const get = jest.fn();

        const fields = await service.get(
            Object.assign(dtoOf(), { dealId: null }),
            portalModel,
            bitrixWithDeal(get),
        );

        expect(get).not.toHaveBeenCalled();
        expect(fields['UF_manager_op' as never]).toBe(12);
    });

    it('сделка не прочиталась или без ответственного — открывший конструктор', async () => {
        const failed = await service.get(
            dtoOf(),
            portalModel,
            bitrixWithDeal(jest.fn().mockRejectedValue(new Error('timeout'))),
        );
        const empty = await service.get(
            dtoOf(),
            portalModel,
            bitrixWithDeal(jest.fn().mockResolvedValue({ result: {} })),
        );

        expect(failed['UF_manager_op' as never]).toBe(12);
        expect(empty['UF_manager_op' as never]).toBe(12);
    });
});
