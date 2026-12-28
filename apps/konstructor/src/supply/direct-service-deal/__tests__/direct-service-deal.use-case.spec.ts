import { Logger } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import type { PBXService } from '@lib/pbx';
import type { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { InitSupplyFlow } from '../../init-supply/dto/init-supply.dto';
import type { InitSupplyContactsService } from '../../init-supply/services/contacts/init-supply-contacts.service';
import type { DirectServiceDealDto } from '../dto/direct-service-deal.dto';
import type { HandoverContext } from '../lib/handover-context';
import { HandoverOperationService } from '../services/handover-operation.service';
import { ServiceDealFinderService } from '../services/service-deal-finder.service';
import type { ServiceDealTransferService } from '../services/service-deal-transfer.service';
import { ServiceDealWriterService } from '../services/service-deal-writer.service';
import { DirectServiceDealUseCase } from '../use-cases/direct-service-deal.use-case';
import {
    COMPANY_ID,
    DOMAIN,
    fieldsWithout,
    makeBitrix,
    makeDto,
    makePortalModel,
    OPERATION_ID,
    SERVICE_DEAL_ID,
    SOURCE_DEAL_ID,
    sourceDeal,
} from './handover.fixtures';
import { makeHandoverRedis } from './handover-redis.fixture';

const setup = (
    options: {
        enabled?: boolean;
        portalFields?: string[];
        withRedis?: boolean;
    } = {},
) => {
    const fake = makeBitrix();
    const pbx = {
        init: jest.fn().mockResolvedValue({
            bitrix: fake.bitrix,
            PortalModel: makePortalModel({
                fields: fieldsWithout(...(options.portalFields ?? [])),
            }),
        }),
    };
    const settings = {
        resolve: jest.fn().mockResolvedValue({
            supplyLightHandoverEnabled: options.enabled ?? true,
        }),
    };
    const contacts = {
        sync: jest.fn().mockResolvedValue({
            contactIds: [11, 12],
            linked: [],
            warnings: [],
        }),
    };
    const transfer = {
        run: jest.fn<Promise<number>, [HandoverContext, unknown]>(() =>
            Promise.resolve(2),
        ),
    };
    const finder = new ServiceDealFinderService();
    const useCase = new DirectServiceDealUseCase(
        pbx as unknown as PBXService,
        settings as unknown as PortalAppSettingsService,
        contacts as unknown as InitSupplyContactsService,
        finder,
        new HandoverOperationService(
            options.withRedis ? makeHandoverRedis().redis : undefined,
        ),
        new ServiceDealWriterService(finder),
        transfer as unknown as ServiceDealTransferService,
    );
    return { ...fake, contacts, pbx, transfer, useCase };
};

describe('DirectServiceDealUseCase', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    describe('prepare: данные окна', () => {
        const prepare = (useCase: DirectServiceDealUseCase) =>
            useCase.prepare({ domain: DOMAIN, sourceDealId: SOURCE_DEAL_ID });

        it('компания, её рег. лист и id комплектов из сделки', async () => {
            const { deal, useCase } = setup();
            deal.get.mockResolvedValue({
                result: sourceDeal({
                    UF_CRM_RPA_ARM_COMPLECT_ID: ['7001', '7002'],
                }),
            });

            expect(await prepare(useCase)).toEqual({
                companyId: COMPANY_ID,
                companyTitle: 'ООО Ромашка',
                currentRegistrationList: '61-000-001',
                complectArmIds: ['7001', '7002'],
                existingServiceDeal: null,
                isServiceDealCheckFailed: false,
            });
        });

        it('Битрикс не ответил на поиск сделки: окно узнаёт, что проверка не удалась', async () => {
            const { deal, useCase } = setup();
            deal.getList.mockRejectedValue(new Error('timeout'));

            expect(await prepare(useCase)).toMatchObject({
                companyId: COMPANY_ID,
                existingServiceDeal: null,
                isServiceDealCheckFailed: true,
            });
        });

        it('сервисная сделка уже есть: приходит вместе с данными', async () => {
            const { deal, useCase } = setup();
            deal.getList.mockResolvedValue({
                result: [{ ID: '300', TITLE: 'ООО Ромашка' }],
            });

            expect(await prepare(useCase)).toMatchObject({
                existingServiceDeal: { id: 300, matchedBy: 'link' },
            });
        });

        it('компания не прочиталась: окно открывается с пустым рег. листом', async () => {
            const { company, useCase } = setup();
            company.get.mockRejectedValue(new Error('timeout'));

            expect(await prepare(useCase)).toMatchObject({
                companyId: COMPANY_ID,
                companyTitle: null,
                currentRegistrationList: null,
            });
        });

        it('поля id комплектов на портале нет: пустой список', async () => {
            const { useCase } = setup({
                portalFields: ['rpa_arm_complect_id'],
            });

            expect(await prepare(useCase)).toMatchObject({
                complectArmIds: [],
            });
        });

        it('сделки нет: понятный отказ', async () => {
            const { deal, useCase } = setup();
            deal.get.mockResolvedValue({ result: undefined });

            await expect(prepare(useCase)).rejects.toThrow(
                'Сделка 100 не найдена',
            );
        });
    });

    describe('execute: передача', () => {
        it('создаёт сервисную сделку и отдаёт итог', async () => {
            const { contacts, transfer, useCase } = setup();
            contacts.sync.mockResolvedValue({
                contactIds: [11],
                linked: [],
                warnings: ['контакт 12 не привязан'],
            });

            expect(await useCase.execute(makeDto(), 9)).toEqual({
                dealId: SERVICE_DEAL_ID,
                action: 'created',
                variantsCopied: 2,
                warnings: ['Контакты: контакт 12 не привязан'],
            });
            const [context, target] = transfer.run.mock.calls[0] ?? [];
            expect(target).toEqual({
                dealId: SERVICE_DEAL_ID,
                action: 'created',
                isNew: true,
            });
            expect(context).toMatchObject({
                companyId: COMPANY_ID,
                contactIds: [11],
                registrationList: '61-000-002',
                armIds: ['7001', '7002'],
            });
        });

        it.each([
            ['сотрудник из сессии важнее тела', 9, 9],
            ['в сессии сотрудника нет: берётся из тела', null, 447],
        ])('автор: %s', async (_label, actor, expected) => {
            const { transfer, useCase } = setup();

            await useCase.execute(makeDto(), actor);

            expect(transfer.run.mock.calls[0]?.[0].dto.userId).toBe(expected);
        });

        it('повтор с теми же данными отдаёт готовый ответ', async () => {
            const { deal, transfer, useCase } = setup({ withRedis: true });

            const first = await useCase.execute(makeDto(), 9);

            expect(await useCase.execute(makeDto(), 9)).toEqual(first);
            expect(deal.set).toHaveBeenCalledTimes(1);
            expect(transfer.run).toHaveBeenCalledTimes(1);
        });

        it('повтор с поправленным менеджером пишет в ту же сделку', async () => {
            const { deal, transfer, useCase } = setup({ withRedis: true });
            await useCase.execute(makeDto(), 9);
            deal.getList.mockResolvedValue({
                result: [{ ID: SERVICE_DEAL_ID, ORIGIN_ID: OPERATION_ID }],
            });

            await useCase.execute(makeDto({ managerOsId: 78 }), 9);

            expect(deal.set).toHaveBeenCalledTimes(1);
            expect(deal.update).toHaveBeenCalledWith(
                SERVICE_DEAL_ID,
                expect.objectContaining({ ASSIGNED_BY_ID: '78' }),
            );
            expect(transfer.run.mock.calls[1]?.[1]).toMatchObject({
                dealId: SERVICE_DEAL_ID,
                isNew: false,
            });
        });

        it('в сделке сменилась компания: отказ до записи, чужой отчёт не уезжает', async () => {
            const { contacts, deal, useCase } = setup();
            deal.get.mockResolvedValue({
                result: sourceDeal({ COMPANY_ID: '556' }),
            });

            await expect(useCase.execute(makeDto(), 9)).rejects.toThrow(
                /сменилась компания/,
            );
            expect(contacts.sync).not.toHaveBeenCalled();
            expect(deal.set).not.toHaveBeenCalled();
        });

        it('конструктор компании не знал: контакты берутся по компании сделки', async () => {
            const { contacts, useCase } = setup();

            await useCase.execute(makeDto({ companyId: null }), 9);

            expect(contacts.sync).toHaveBeenCalledWith(
                expect.objectContaining({ companyId: COMPANY_ID }),
                expect.anything(),
            );
        });

        it.each([
            ['только сделки: голый id', { DEAL: 'Y', LEAD: 'N' }, '100'],
            ['разные карточки: с префиксом', { DEAL: 'Y', LEAD: 'Y' }, 'D_100'],
        ])('поле связи принимает %s', async (_label, settings, expected) => {
            const { deal, useCase } = setup();
            deal.getFieldsList.mockResolvedValue({
                result: [
                    {
                        FIELD_NAME: 'UF_CRM_TO_SALE_DEAL',
                        SETTINGS: settings,
                    },
                ],
            });

            await useCase.execute(makeDto(), 9);

            const [values] = deal.set.mock.calls[0] as [
                Record<string, unknown>,
            ];
            expect(values.UF_CRM_TO_SALE_DEAL).toBe(expected);
        });

        it('настройка поля связи не прочитана: передача идёт с префиксом', async () => {
            const { deal, useCase } = setup();
            deal.getFieldsList.mockRejectedValue(new Error('timeout'));

            expect(await useCase.execute(makeDto(), 9)).toMatchObject({
                warnings: [],
            });
            const [values] = deal.set.mock.calls[0] as [
                Record<string, unknown>,
            ];
            expect(values.UF_CRM_TO_SALE_DEAL).toBe('D_100');
        });

        it('рег. лист и id комплектов очищаются от пробелов и повторов', async () => {
            const { transfer, useCase } = setup();

            await useCase.execute(
                makeDto({
                    clientArmId: '  61-000-003 ',
                    complectArmIds: [' 7001 ', '7001', ''],
                }),
                9,
            );

            expect(transfer.run.mock.calls[0]?.[0]).toMatchObject({
                registrationList: '61-000-003',
                armIds: ['7001'],
            });
        });

        it.each<[string, Partial<DirectServiceDealDto>, RegExp]>([
            [
                'перезаключение',
                { flow: InitSupplyFlow.RENEWAL },
                /только поставка/,
            ],
            ['конструктор без сделки', { dealId: null }, /без сделки/],
        ])('%s: отказ до обращения к Битриксу', async (_label, over, text) => {
            const { deal, useCase } = setup();

            const result = useCase.execute(makeDto(over), 9);

            await expect(result).rejects.toBeInstanceOf(UserInputException);
            await expect(result).rejects.toThrow(text);
            expect(deal.get).not.toHaveBeenCalled();
        });
    });

    it('настройка портала выключена: закрыты обе ручки', async () => {
        const { pbx, useCase } = setup({ enabled: false });

        await expect(useCase.execute(makeDto(), 9)).rejects.toThrow(
            /выключена в настройках портала/,
        );
        await expect(
            useCase.prepare({ domain: DOMAIN, sourceDealId: SOURCE_DEAL_ID }),
        ).rejects.toThrow(/выключена в настройках портала/);
        expect(pbx.init).not.toHaveBeenCalled();
    });
});
