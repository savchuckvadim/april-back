import { Injectable } from '@nestjs/common';
import {
    IMPORT_TEMPLATE_FILE_NAME,
    XLSX_MIME_TYPE,
    buildImportTemplate,
} from '@lib/data-import';
import {
    DATA_IMPORT_TEMPLATE_FORMAT,
    DataImportTemplateFormat,
} from '../dto/data-import-template-query.dto';
import {
    CSV_MIME_TYPE,
    IMPORT_CSV_TEMPLATE_FILE_NAME,
    buildImportCsvTemplate,
} from '../services/import-csv-template.builder';

export interface DataImportTemplateFile {
    buffer: Buffer;
    fileName: string;
    mimeType: string;
}

/** Шаблон загрузки клиентов (.xlsx или .csv). Без состояния и без Битрикса. */
@Injectable()
export class DataImportTemplateUseCase {
    async execute(
        format: DataImportTemplateFormat = DATA_IMPORT_TEMPLATE_FORMAT.xlsx,
    ): Promise<DataImportTemplateFile> {
        if (format === DATA_IMPORT_TEMPLATE_FORMAT.csv) {
            return {
                buffer: buildImportCsvTemplate(),
                fileName: IMPORT_CSV_TEMPLATE_FILE_NAME,
                mimeType: CSV_MIME_TYPE,
            };
        }
        return {
            buffer: await buildImportTemplate(),
            fileName: IMPORT_TEMPLATE_FILE_NAME,
            mimeType: XLSX_MIME_TYPE,
        };
    }
}
