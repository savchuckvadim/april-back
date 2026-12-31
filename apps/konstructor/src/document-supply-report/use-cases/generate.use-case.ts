import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentSupplyReportGenerateDto } from '../dto/document-supply-report-generate.dto';
import {
    SupplyReportDataService,
    type SupplyReportTemplateData,
} from '../services/data/supply-report-data.service';
import { SupplyReportTemplateService } from '../services/template/supply-report-template.service';
import { SupplyReportTemplateSourceService } from '../services/template/supply-report-template-source.service';
import { SupplyReportPdfService } from '../services/pdf/supply-report-pdf.service';
import { SupplyReportPdfBuildService } from '../direct-pdf/services/supply-report-pdf-build.service';
import { SupplyReportFormat } from '../lib/supply-report-format';
import { SupplyReportBitrixService } from '../services/bitrix/supply-report-bitrix.service';
import { FileLinkService } from '@lib/core/file-link/file-link.service';
import dayjs from 'dayjs';
import { PBXService } from '@lib/pbx';
import { getErrorString } from '@lib/shared';
import { SupplyReportGenerateResultDto } from '../dto/document-supply-report-response.dto';
import { ErPacketCatalogService } from '../../document-generate/infoblocks/er-packet-catalog.service';

/** Файл отчёта и ссылки на него. */
interface ReportFiles {
    fileName: string;
    /** Ссылка на основной файл: docx, у PDF-отчёта сам PDF. */
    link: string;
    pdfLink?: string;
}

@Injectable()
export class GenerateUseCase {
    private readonly logger = new Logger(GenerateUseCase.name);

    constructor(
        private readonly dataService: SupplyReportDataService,
        private readonly templateService: SupplyReportTemplateService,
        private readonly templateSource: SupplyReportTemplateSourceService,
        private readonly pdfService: SupplyReportPdfService,
        private readonly directPdf: SupplyReportPdfBuildService,
        private readonly pbx: PBXService,
        private readonly fileLinkService: FileLinkService,
        private readonly configService: ConfigService,
        private readonly erPacketCatalog: ErPacketCatalogService,
    ) {}

    /**
     * Собирает отчёт о поставке и возвращает ссылки на него.
     *
     * Ошибки НЕ гасятся в `{success:false}`: их подхватывает
     * GlobalExceptionFilter (и шлёт алерт), а фронт видит ненулевой resultCode.
     * Исключение — побочные эффекты (PDF, комментарий в таймлайн): из-за них
     * терять уже собранный документ нельзя.
     */
    async execute(
        dto: DocumentSupplyReportGenerateDto,
    ): Promise<SupplyReportGenerateResultDto> {
        const { domain, dealId } = dto;
        const { bitrix } = await this.pbx.init(domain);
        const bitrixService = new SupplyReportBitrixService(bitrix);

        const isPdf = dto.format === SupplyReportFormat.PDF;

        const { fileName, link, pdfLink } = isPdf
            ? await this.createPdfReport(dto)
            : await this.createWordReport(dto);

        if (dealId) {
            try {
                // у PDF-отчёта своей второй ссылки нет: он сам и есть ссылка
                await bitrixService.addTimelineComment(
                    domain,
                    dealId,
                    fileName,
                    link,
                    isPdf ? undefined : pdfLink,
                );
            } catch (error) {
                this.logger.warn(
                    `Комментарий в таймлайн сделки ${dealId} не ушёл: ${getErrorString(error)}`,
                );
            }
        }

        return {
            link,
            // отдельного base64-роута (Laravel supply-report) в несте нет,
            // а init-supply скачивает файл именно по прямой ссылке
            document: link,
            file: link,
            pdfLink,
        };
    }

    /**
     * Word-отчёт: шаблон (БД или storage) → docx → PDF-копия через LibreOffice.
     * Путь по умолчанию: старые вызовы без `format` идут сюда.
     */
    private async createWordReport(
        dto: DocumentSupplyReportGenerateDto,
    ): Promise<ReportFiles> {
        const { domain, userId } = dto;

        // Единственная точка выбора шаблона: строка из БД, без неё — зонд
        // по storage (домен → общий файл).
        const template = await this.templateSource.resolve({
            domain,
            providerId: dto.providerId,
            contractType: dto.contractType,
            clientType: dto.clientType,
            supplyType: dto.supply?.type,
        });

        const templateData = await this.prepareTemplateData(dto);

        const { filePath: docxFilePath, fileName } =
            await this.templateService.createWordDocument(
                templateData,
                domain,
                userId,
                template.path,
            );

        const currentYear = dayjs().format('YYYY');
        const link = await this.buildAbsoluteLink(
            domain,
            userId,
            currentYear,
            fileName,
        );

        const pdfLink = await this.createPdfLink(
            docxFilePath,
            fileName,
            domain,
            userId,
            currentYear,
        );

        return { fileName, link, pdfLink };
    }

    /**
     * PDF-отчёт (`format: 'pdf'`): рисуется сразу из данных отчёта, без
     * Word-шаблона и LibreOffice. Шаблон не ищется: отсутствие файла шаблона
     * этот путь не ломает. Ссылки link, document и file ведут на PDF, pdfLink
     * совпадает с ними.
     */
    private async createPdfReport(
        dto: DocumentSupplyReportGenerateDto,
    ): Promise<ReportFiles> {
        const { domain, userId } = dto;
        const templateData = await this.prepareTemplateData(dto);

        const { fileName, year } = await this.directPdf.createPdfDocument(
            templateData,
            domain,
            userId,
        );
        const link = await this.buildAbsoluteLink(
            domain,
            userId,
            year,
            fileName,
        );
        return { fileName, link, pdfLink: link };
    }

    /** Данные отчёта; состав пакетов ЭР в запросе не приходит, он из каталога. */
    private async prepareTemplateData(
        dto: DocumentSupplyReportGenerateDto,
    ): Promise<SupplyReportTemplateData> {
        return this.dataService.prepareTemplateData(
            dto,
            await this.erPacketCatalog.getPackets(),
        );
    }

    /**
     * Абсолютная ссылка на файл.
     *
     * `FileLinkService` отдаёт относительный `/api/files/<token>`, а ссылка
     * уходит наружу: её скачивает init-supply (axios без базового домена) и
     * открывает менеджер из таймлайна.
     */
    private async buildAbsoluteLink(
        domain: string,
        userId: number,
        year: string,
        fileName: string,
    ): Promise<string> {
        const rootLink = await this.fileLinkService.createPublicLink(
            domain,
            userId,
            'konstructor',
            'supply',
            year,
            fileName,
        );

        const baseUrl = (
            this.configService.get<string>('APP_URL') ?? ''
        ).replace(/\/+$/, '');

        return `${baseUrl}${rootLink}`;
    }

    /** PDF-версия отчёта. Не получилось — отчёт всё равно отдаём. */
    private async createPdfLink(
        docxFilePath: string,
        fileName: string,
        domain: string,
        userId: number,
        year: string,
    ): Promise<string | undefined> {
        try {
            await this.pdfService.convertToPdf(docxFilePath);
            const pdfFileName = fileName.replace(/\.docx$/, '.pdf');
            return await this.buildAbsoluteLink(
                domain,
                userId,
                year,
                pdfFileName,
            );
        } catch (error) {
            this.logger.warn(
                `Конвертация отчёта в PDF не удалась: ${getErrorString(error)}`,
            );
            return undefined;
        }
    }
}
