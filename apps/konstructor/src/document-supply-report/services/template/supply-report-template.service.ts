import { Injectable, Logger } from '@nestjs/common';
import { StorageService, StorageType } from '@lib/core/storage';
import Docxtemplater from 'docxtemplater';
import PizZip from 'pizzip';
import { SupplyReportTemplateData } from '../data/supply-report-data.service';
import { getErrorString } from '@lib/shared';
import { TEMPLATE_TEXT_PARTS } from '../../../contract/generate/lib/template-dollar.util';
import { convertPhpWordTemplate } from '../../lib/php-word-template.util';
import { buildSupplyReportFileTarget } from '../../lib/supply-report-file.util';
import { buildSupplyReportRenderData } from '../../lib/supply-report-render-data.util';

@Injectable()
export class SupplyReportTemplateService {
    private readonly logger = new Logger(SupplyReportTemplateService.name);

    constructor(private readonly storageService: StorageService) {}

    /**
     * Собирает docx отчёта из шаблона.
     *
     * Место и имя файла — `buildSupplyReportFileTarget` (там же, почему путь
     * именно такой).
     *
     * `templatePath` приходит готовым: выбор файла (БД или зонд по storage)
     * — ответственность `SupplyReportTemplateSourceService`. Здесь остаётся
     * только сборка документа, поэтому прежний флаг `isNewTemplate` ушёл
     * вместе с веткой, которая его читала.
     */
    async createWordDocument(
        templateData: SupplyReportTemplateData,
        domain: string,
        userId: number,
        templatePath: string,
    ): Promise<{ filePath: string; fileName: string; subPath: string }> {
        const templateBuffer = await this.storageService.readFile(templatePath);
        const zip = new PizZip(templateBuffer);
        // шаблоны из Laravel написаны под PhpWord — переводим на синтаксис docxtemplater
        for (const part of zip.file(TEMPLATE_TEXT_PARTS)) {
            zip.file(part.name, convertPhpWordTemplate(part.asText()));
        }

        const doc = new Docxtemplater(zip, {
            paragraphLoop: true,
            linebreaks: true,
            // незаполненное поле — пустое место, а не «undefined»
            nullGetter: () => '',
        });

        // ОДИН объект и ОДИН render: doc.setData() заменяет весь набор данных
        // целиком, поэтому серия вызовов оставляла в документе только последний
        this.renderTemplate(
            doc,
            buildSupplyReportRenderData(templateData, domain),
        );

        const buffer = doc.getZip().generate({
            type: 'nodebuffer',
            compression: 'DEFLATE',
        });

        const { fileName, subPath } = buildSupplyReportFileTarget(
            'docx',
            domain,
            userId,
        );

        const filePath = await this.storageService.saveFile(
            buffer,
            fileName,
            StorageType.PUBLIC,
            subPath,
        );

        this.logger.log(`Отчёт о поставке собран: ${filePath}`);

        return { filePath, fileName, subPath };
    }

    /** Единственный render: падение шаблона — ошибка генерации. */
    private renderTemplate(
        doc: Docxtemplater,
        renderData: Record<string, unknown>,
    ): void {
        try {
            doc.render(renderData);
        } catch (error) {
            this.logger.error(
                `Не удалось отрендерить шаблон отчёта: ${getErrorString(error)}`,
            );
            throw error;
        }
    }
}
