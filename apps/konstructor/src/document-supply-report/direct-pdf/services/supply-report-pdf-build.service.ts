import { Injectable, Logger } from '@nestjs/common';
import { StorageService, StorageType } from '@lib/core/storage';
import { buildSupplyReportFileTarget } from '../../lib/supply-report-file.util';
import type { SupplyReportTemplateData } from '../../services/data/supply-report-data.service';
import { SupplyReportPdfModelService } from './supply-report-pdf-model.service';
import { SupplyReportPdfRenderService } from './supply-report-pdf-render.service';

export interface SupplyReportPdfFile {
    filePath: string;
    fileName: string;
    subPath: string;
    year: string;
}

/**
 * Отчёт о поставке сразу в PDF, без Word-шаблона и LibreOffice: данные
 * отчёта → модель (`SupplyReportPdfModelService`) → PDF
 * (`SupplyReportPdfRenderService`) → публичное хранилище. Файл лежит там же и
 * называется так же, как Word-отчёт (`buildSupplyReportFileTarget`), поэтому
 * ссылку на него делает тот же `FileLinkService`.
 */
@Injectable()
export class SupplyReportPdfBuildService {
    private readonly logger = new Logger(SupplyReportPdfBuildService.name);

    constructor(
        private readonly models: SupplyReportPdfModelService,
        private readonly renderer: SupplyReportPdfRenderService,
        private readonly storageService: StorageService,
    ) {}

    async createPdfDocument(
        templateData: SupplyReportTemplateData,
        domain: string,
        userId: number,
        styleCode?: string | null,
    ): Promise<SupplyReportPdfFile> {
        const model = this.models.build(templateData, domain, styleCode);
        const { buffer } = await this.renderer.render(model);

        const { fileName, subPath, year } = buildSupplyReportFileTarget(
            'pdf',
            domain,
            userId,
        );
        const filePath = await this.storageService.saveFile(
            buffer,
            fileName,
            StorageType.PUBLIC,
            subPath,
        );

        this.logger.log(`PDF отчёта о поставке собран: ${filePath}`);

        return { filePath, fileName, subPath, year };
    }
}
