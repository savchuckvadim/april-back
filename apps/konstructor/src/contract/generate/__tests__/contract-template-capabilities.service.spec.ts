import { NotFoundException } from '@nestjs/common';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { ClientTypeEnum } from '@app/konstructor/document-generate/type/client.type';
import { SupplyTypeEnum } from '@app/konstructor/document-generate/type/supply.type';
import { ContractGenerateController } from '../contract-generate.controller';
import { ContractTemplateCapabilitiesRequestDto } from '../dto/contract-template-capabilities.dto';
import { ContractTemplateCapabilitiesService } from '../services/contract-template-capabilities.service';
import { docxOf, paragraph } from './fixtures/docx-template.fixture';

const request = (
    over: Partial<ContractTemplateCapabilitiesRequestDto> = {},
): ContractTemplateCapabilitiesRequestDto => ({
    domain: 'gsr.bitrix24.ru',
    providerId: 12,
    contractType: CONTRACT_LTYPE.SERVICE,
    clientType: ClientTypeEnum.ORG,
    supplyType: SupplyTypeEnum.INTERNET,
    ...over,
});

const TEMPLATE_PATH =
    'storage/app/konstructor/templates/contract/etalon/service/internet/commerc/template.docx';

const makeService = (template: Buffer) => {
    const readFile = jest.fn().mockResolvedValue(template);
    const resolveScope = jest
        .fn()
        .mockResolvedValue({ path: TEMPLATE_PATH, templateId: '42' });
    const service = new ContractTemplateCapabilitiesService(
        { readFile } as never,
        { resolveScope } as never,
    );
    return { service, readFile, resolveScope };
};

describe('ContractTemplateCapabilitiesService', () => {
    it('отвечает id шаблона и тремя признаками циклов', async () => {
        const { service } = makeService(
            docxOf([
                paragraph('{#spec', 'ifications}'),
                paragraph('{#garants}'),
                paragraph('{#products}'),
            ]),
        );

        await expect(service.getCapabilities(request())).resolves.toEqual({
            templateId: '42',
            supportsSpecifications: true,
            supportsGarants: true,
            supportsProductRows: true,
        });
    });

    it('шаблон прежнего вида: все признаки ложны', async () => {
        const { service } = makeService(
            docxOf([paragraph('Договор {contract_number}')]),
        );

        await expect(service.getCapabilities(request())).resolves.toEqual({
            templateId: '42',
            supportsSpecifications: false,
            supportsGarants: false,
            supportsProductRows: false,
        });
    });

    it('шаблон подбирается теми же признаками, что у генерации, и читается из хранилища', async () => {
        const { service, resolveScope, readFile } = makeService(
            docxOf([paragraph('{#products}')]),
        );

        await service.getCapabilities(
            request({ supplyType: SupplyTypeEnum.PROXIMA }),
        );

        expect(resolveScope).toHaveBeenCalledWith({
            domain: 'gsr.bitrix24.ru',
            providerId: 12,
            contractType: CONTRACT_LTYPE.SERVICE,
            clientType: ClientTypeEnum.ORG,
            supplyType: SupplyTypeEnum.PROXIMA,
        });
        expect(readFile).toHaveBeenCalledWith(TEMPLATE_PATH);
    });

    it('нет шаблона — тот же ответ 404, что у генерации, файл не читается', async () => {
        const { service, resolveScope, readFile } = makeService(
            docxOf([paragraph('{#products}')]),
        );
        resolveScope.mockRejectedValue(
            new NotFoundException(
                'Нет шаблона договора: «Лицензионный договор»',
            ),
        );

        await expect(service.getCapabilities(request())).rejects.toThrow(
            NotFoundException,
        );
        await expect(service.getCapabilities(request())).rejects.toThrow(
            'Нет шаблона договора',
        );
        expect(readFile).not.toHaveBeenCalled();
    });
});

describe('POST contract/template-capabilities', () => {
    it('контроллер отдаёт ответ сервиса возможностей без изменений', async () => {
        const getCapabilities = jest.fn().mockResolvedValue({
            templateId: '7',
            supportsSpecifications: false,
            supportsGarants: true,
            supportsProductRows: false,
        });
        const controller = new ContractGenerateController(
            {} as never,
            { getCapabilities } as never,
        );
        const dto = request();

        await expect(controller.templateCapabilities(dto)).resolves.toEqual({
            templateId: '7',
            supportsSpecifications: false,
            supportsGarants: true,
            supportsProductRows: false,
        });
        expect(getCapabilities).toHaveBeenCalledWith(dto);
    });

    it('ручка — POST contract/template-capabilities, генерация остаётся на contract/generate', () => {
        const route = (method: keyof ContractGenerateController): unknown =>
            Reflect.getMetadata(
                'path',
                ContractGenerateController.prototype[method],
            );

        expect(Reflect.getMetadata('path', ContractGenerateController)).toBe(
            'contract',
        );
        expect(route('templateCapabilities')).toBe('template-capabilities');
        expect(route('generateContract')).toBe('generate');
    });
});
