import {
    EnumPortalAppCode,
    getPortalAppDefaults,
} from '@lib/portal-lib/store/app-settings';
import { ClientTypeEnum } from '../../document-generate/type/client.type';
import { CONTRACT_LTYPE } from '../../document-generate/type/contract.type';
import { SupplyTypeEnum } from '../../document-generate/type/supply.type';
import { DocumentSupplyInitFormDto } from '../dto/document-supply-init-form.dto';
import { SupplyReportFormRequestDto } from '../dto/supply-report-form.dto';
import { getSupplyReportFormFields } from '../lib/supply-report-form';
import { InitFormService } from '../services/init-form.service';
import { SupplyReportTemplateOrigin } from '../services/template/supply-report-template-source.service';

const DOMAIN = 'gsr.bitrix24.ru';

const dto = (
    over: Partial<DocumentSupplyInitFormDto> = {},
): DocumentSupplyInitFormDto =>
    ({
        domain: DOMAIN,
        companyId: '1',
        contractType: CONTRACT_LTYPE.ABON,
        complect: { name: 'Комплект', title: 'Комплект' },
        products: [],
        arows: [],
        consalting: { product: null },
        star: { product: null },
        productSet: {},
        isSupplyReport: true,
        ...over,
    }) as unknown as DocumentSupplyInitFormDto;

describe('InitFormService — состав формы отчёта', () => {
    let resolveTemplate: jest.Mock;
    let resolveSettings: jest.Mock;
    let service: InitFormService;
    const defaults = getPortalAppDefaults(EnumPortalAppCode.konstructor);

    beforeEach(() => {
        // по умолчанию строки в БД нет: состав формы из кода
        resolveTemplate = jest.fn().mockResolvedValue({
            path: 'any.docx',
            origin: SupplyReportTemplateOrigin.STORAGE_FALLBACK,
            templateId: null,
        });

        resolveSettings = jest.fn().mockResolvedValue(defaults);

        service = new InitFormService(
            // bitrix отдаёт пустой список реквизитов: ветка client нам не важна
            {
                init: jest.fn().mockResolvedValue({
                    bitrix: {
                        requisite: {
                            getList: jest
                                .fn()
                                .mockResolvedValue({ result: [] }),
                        },
                        api: {
                            call: jest.fn().mockResolvedValue({ result: [] }),
                        },
                    },
                }),
            } as never,
            { findByDomain: jest.fn().mockResolvedValue([]) } as never,
            { resolve: resolveTemplate } as never,
            // общая форма и спецификация — отдельный сервис, здесь не проверяются
            {
                legacyContractForm: jest.fn().mockReturnValue([]),
                legacySpecification: jest.fn().mockReturnValue([]),
            } as never,
            { resolve: resolveSettings } as never,
        );
    });

    it('строки в БД нет: форма из кода', async () => {
        const result = await service.frontInit(dto());

        expect(result.supply).toHaveLength(15);
        expect(result.supply?.[0].code).toBe('sale_date');
        expect(result.supply?.[0].isRequired).toBe(true);
    });

    it('настройка из строки БД применяется к isRequired', async () => {
        resolveTemplate.mockResolvedValue({
            path: 'any.docx',
            origin: SupplyReportTemplateOrigin.DB,
            templateId: '7',
            fieldOverrides: {
                requiredCodes: ['contract_number'],
                optionalCodes: ['sale_date'],
            },
        });

        const result = await service.frontInit(dto());

        const byCode = new Map(result.supply?.map(f => [f.code, f]) ?? []);
        expect(byCode.get('contract_number')?.isRequired).toBe(true);
        expect(byCode.get('sale_date')?.isRequired).toBe(false);
        // состав и порядок не изменились
        expect(result.supply).toHaveLength(15);
        expect(result.supply?.[0].code).toBe('sale_date');
    });

    it('признаки подбора уходят из DTO', async () => {
        resolveTemplate.mockResolvedValue({
            path: 'any.docx',
            origin: SupplyReportTemplateOrigin.STORAGE_FALLBACK,
            templateId: null,
        });

        await service.frontInit(
            dto({
                providerId: 12,
                supplyType: SupplyTypeEnum.INTERNET,
                // легаси-конструктор шлёт SelectItem, а не строку-код
                clientType: { code: ClientTypeEnum.ORG },
            }),
        );

        expect(resolveTemplate).toHaveBeenCalledWith({
            domain: DOMAIN,
            providerId: 12,
            contractType: CONTRACT_LTYPE.ABON,
            clientType: { code: ClientTypeEnum.ORG },
            supplyType: SupplyTypeEnum.INTERNET,
        });
    });

    it('падение подбора НЕ валит форму: менеджеру она нужна и без БД шаблонов', async () => {
        resolveTemplate.mockRejectedValue(new Error('БД недоступна'));

        const result = await service.frontInit(dto());

        expect(result.supply).toHaveLength(15);
        expect(result.supply?.[0].isRequired).toBe(true);
    });

    describe('настройка портала', () => {
        const request = {
            domain: DOMAIN,
            providerId: 1,
            contractType: CONTRACT_LTYPE.SERVICE,
            clientType: ClientTypeEnum.ORG,
            supplyType: SupplyTypeEnum.INTERNET,
        } as unknown as SupplyReportFormRequestDto;
        const requiredOf = async () => {
            const fields = await service.formFields(request);
            return Object.fromEntries(
                fields.map(field => [field.code, field.isRequired]),
            );
        };

        it('ничего не задано: форма та же, что в коде', async () => {
            expect(await service.formFields(request)).toEqual(
                getSupplyReportFormFields(),
            );
            expect(resolveSettings).toHaveBeenCalledWith(
                DOMAIN,
                EnumPortalAppCode.konstructor,
            );
        });

        it('обязательны только отмеченные поля; чужие для настройки не меняются', async () => {
            resolveSettings.mockResolvedValue({
                ...defaults,
                supplyReportFieldsRequired: 'sale_date,contract_number',
            });

            const required = await requiredOf();

            expect(required).toMatchObject({
                sale_date: true,
                contract_number: true,
                client_call_date: false,
                situation_comments: false,
                // в настройке таких полей нет
                is_contract_done: true,
                in_ork: true,
            });
        });

        it('обязательность шаблона отчёта сильнее настройки портала', async () => {
            resolveSettings.mockResolvedValue({
                ...defaults,
                supplyReportFieldsRequired: 'sale_date',
            });
            resolveTemplate.mockResolvedValue({
                path: 'any.docx',
                origin: SupplyReportTemplateOrigin.DB,
                templateId: '7',
                fieldOverrides: {
                    requiredCodes: ['situation_comments'],
                    optionalCodes: ['sale_date'],
                },
            });

            expect(await requiredOf()).toMatchObject({
                situation_comments: true,
                sale_date: false,
            });
        });

        it('настройки не прочитались: обязательность из кода', async () => {
            resolveSettings.mockRejectedValue(new Error('Redis недоступен'));

            expect(await service.formFields(request)).toEqual(
                getSupplyReportFormFields(),
            );
        });
    });

    it('без isSupplyReport формы отчёта нет и подбор не нужен', async () => {
        const result = await service.frontInit(dto({ isSupplyReport: false }));

        expect(result.supply).toBeUndefined();
        expect(resolveTemplate).not.toHaveBeenCalled();
    });
});
