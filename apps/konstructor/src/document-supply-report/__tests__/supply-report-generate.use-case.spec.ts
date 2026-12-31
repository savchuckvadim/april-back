import { ConfigService } from '@nestjs/config';
import { FileLinkService } from '@lib/core/file-link/file-link.service';
import { PBXService } from '@lib/pbx';
import { DocumentSupplyReportGenerateDto } from '../dto/document-supply-report-generate.dto';
import { SupplyReportFormat } from '../lib/supply-report-format';
import { SupplyReportBitrixService } from '../services/bitrix/supply-report-bitrix.service';
import { SupplyReportDataService } from '../services/data/supply-report-data.service';
import { SupplyReportPdfService } from '../services/pdf/supply-report-pdf.service';
import { SupplyReportTemplateService } from '../services/template/supply-report-template.service';
import { SupplyReportTemplateSourceService } from '../services/template/supply-report-template-source.service';
import { SupplyReportPdfBuildService } from '../direct-pdf/services/supply-report-pdf-build.service';
import { GenerateUseCase } from '../use-cases/generate.use-case';
import { ErPacketCatalogService } from '../../document-generate/infoblocks/er-packet-catalog.service';

jest.mock('../services/bitrix/supply-report-bitrix.service');

/**
 * Формат отчёта в запросе generate-document: без поля (и со значением docx)
 * отчёт собирается в Word как раньше, с `pdf` рисуется сразу в PDF.
 */
describe('GenerateUseCase: формат отчёта о поставке', () => {
    const YEAR = '2026';
    const templateData = { bx_deal: '10500' };
    const erPackets = [{ name: 'Пакет ЭР', ers: [{ name: 'ЭР. Налоги' }] }];

    const bitrix = { domain: 'gsr.bitrix24.ru' };

    let addTimelineComment: jest.Mock;
    let pbx: { init: jest.Mock };
    let templateSource: { resolve: jest.Mock };
    let templateService: { createWordDocument: jest.Mock };
    let dataService: { prepareTemplateData: jest.Mock };
    let pdfService: { convertToPdf: jest.Mock };
    let directPdf: { createPdfDocument: jest.Mock };
    let fileLink: { createPublicLink: jest.Mock };
    let useCase: GenerateUseCase;

    const dto = (over: Record<string, unknown> = {}) =>
        ({
            domain: 'gsr.bitrix24.ru',
            userId: 7,
            dealId: '20700',
            providerId: 3,
            contractType: 'abon',
            clientType: 'org',
            supply: { type: 'internet' },
            ...over,
        }) as unknown as DocumentSupplyReportGenerateDto;

    beforeEach(() => {
        addTimelineComment = jest.fn().mockResolvedValue(undefined);
        (SupplyReportBitrixService as unknown as jest.Mock).mockImplementation(
            () => ({ addTimelineComment }),
        );
        templateSource = {
            resolve: jest.fn().mockResolvedValue({ path: 'tpl.docx' }),
        };
        templateService = {
            createWordDocument: jest.fn().mockResolvedValue({
                filePath: '/data/Отчет_о_продаже_aaa.docx',
                fileName: 'Отчет_о_продаже_aaa.docx',
            }),
        };
        dataService = {
            prepareTemplateData: jest.fn().mockReturnValue(templateData),
        };
        pdfService = { convertToPdf: jest.fn().mockResolvedValue('x.pdf') };
        directPdf = {
            createPdfDocument: jest.fn().mockResolvedValue({
                filePath: '/data/Отчет_о_продаже_bbb.pdf',
                fileName: 'Отчет_о_продаже_bbb.pdf',
                subPath: 'konstructor/supply/2026/gsr.bitrix24.ru/7',
                year: YEAR,
            }),
        };
        fileLink = {
            createPublicLink: jest
                .fn()
                .mockImplementation(
                    (
                        _domain: string,
                        _userId: number,
                        _a: string,
                        _b: string,
                        _year: string,
                        fileName: string,
                    ) => Promise.resolve(`/api/files/${fileName}`),
                ),
        };

        pbx = { init: jest.fn().mockResolvedValue({ bitrix }) };

        useCase = new GenerateUseCase(
            dataService as unknown as SupplyReportDataService,
            templateService as unknown as SupplyReportTemplateService,
            templateSource as unknown as SupplyReportTemplateSourceService,
            pdfService as unknown as SupplyReportPdfService,
            directPdf as unknown as SupplyReportPdfBuildService,
            pbx as unknown as PBXService,
            fileLink as unknown as FileLinkService,
            {
                get: jest.fn().mockReturnValue('https://api.example.test'),
            } as unknown as ConfigService,
            {
                getPackets: jest.fn().mockResolvedValue(erPackets),
            } as unknown as ErPacketCatalogService,
        );
    });

    it.each([SupplyReportFormat.DOCX, SupplyReportFormat.PDF])(
        'format=%s: данные отчёта собираются с пакетами ЭР каталога',
        async format => {
            const request = dto({ format });

            await useCase.execute(request);

            expect(dataService.prepareTemplateData).toHaveBeenCalledWith(
                request,
                erPackets,
            );
        },
    );

    it('без format: Word по шаблону и PDF-копия через LibreOffice, как раньше', async () => {
        const result = await useCase.execute(dto());

        expect(templateSource.resolve).toHaveBeenCalledTimes(1);
        expect(templateService.createWordDocument).toHaveBeenCalledWith(
            templateData,
            'gsr.bitrix24.ru',
            7,
            'tpl.docx',
        );
        expect(pdfService.convertToPdf).toHaveBeenCalledTimes(1);
        expect(directPdf.createPdfDocument).not.toHaveBeenCalled();
        expect(result).toEqual({
            link: 'https://api.example.test/api/files/Отчет_о_продаже_aaa.docx',
            document:
                'https://api.example.test/api/files/Отчет_о_продаже_aaa.docx',
            file: 'https://api.example.test/api/files/Отчет_о_продаже_aaa.docx',
            pdfLink:
                'https://api.example.test/api/files/Отчет_о_продаже_aaa.pdf',
        });
    });

    it('format=docx идёт тем же путём, что и без поля', async () => {
        await useCase.execute(dto({ format: SupplyReportFormat.DOCX }));

        expect(templateService.createWordDocument).toHaveBeenCalledTimes(1);
        expect(directPdf.createPdfDocument).not.toHaveBeenCalled();
    });

    it('комментарий пишет Битрикс портала из запроса, карта у Laravel не берётся', async () => {
        await useCase.execute(dto());

        expect(pbx.init).toHaveBeenCalledTimes(1);
        expect(pbx.init).toHaveBeenCalledWith('gsr.bitrix24.ru');
        expect(SupplyReportBitrixService).toHaveBeenCalledWith(bitrix);
    });

    it('Word-отчёт: в таймлайн уходят обе ссылки', async () => {
        await useCase.execute(dto());

        expect(addTimelineComment).toHaveBeenCalledWith(
            'gsr.bitrix24.ru',
            '20700',
            'Отчет_о_продаже_aaa.docx',
            'https://api.example.test/api/files/Отчет_о_продаже_aaa.docx',
            'https://api.example.test/api/files/Отчет_о_продаже_aaa.pdf',
        );
    });

    it('format=pdf: шаблон не ищется, Word и LibreOffice не нужны', async () => {
        await useCase.execute(dto({ format: SupplyReportFormat.PDF }));

        expect(directPdf.createPdfDocument).toHaveBeenCalledWith(
            templateData,
            'gsr.bitrix24.ru',
            7,
        );
        expect(templateSource.resolve).not.toHaveBeenCalled();
        expect(templateService.createWordDocument).not.toHaveBeenCalled();
        expect(pdfService.convertToPdf).not.toHaveBeenCalled();
    });

    it('format=pdf: link, document, file и pdfLink ведут на PDF', async () => {
        const result = await useCase.execute(
            dto({ format: SupplyReportFormat.PDF }),
        );
        const pdf =
            'https://api.example.test/api/files/Отчет_о_продаже_bbb.pdf';

        expect(result).toEqual({
            link: pdf,
            document: pdf,
            file: pdf,
            pdfLink: pdf,
        });
        // ссылка строится по году и имени файла, которые вернула сборка PDF
        expect(fileLink.createPublicLink).toHaveBeenCalledWith(
            'gsr.bitrix24.ru',
            7,
            'konstructor',
            'supply',
            YEAR,
            'Отчет_о_продаже_bbb.pdf',
        );
    });

    it('format=pdf: в таймлайн уходит одна ссылка, на PDF', async () => {
        await useCase.execute(dto({ format: SupplyReportFormat.PDF }));

        expect(addTimelineComment).toHaveBeenCalledWith(
            'gsr.bitrix24.ru',
            '20700',
            'Отчет_о_продаже_bbb.pdf',
            'https://api.example.test/api/files/Отчет_о_продаже_bbb.pdf',
            undefined,
        );
    });

    it('комментарий в таймлайн не ушёл — отчёт всё равно отдаётся', async () => {
        addTimelineComment.mockRejectedValue(new Error('нет прав'));

        const result = await useCase.execute(
            dto({ format: SupplyReportFormat.PDF }),
        );

        expect(result.file).toContain('Отчет_о_продаже_bbb.pdf');
    });

    it('сделки нет — комментарий не пишется', async () => {
        await useCase.execute(
            dto({ format: SupplyReportFormat.PDF, dealId: undefined }),
        );

        expect(addTimelineComment).not.toHaveBeenCalled();
    });
});
