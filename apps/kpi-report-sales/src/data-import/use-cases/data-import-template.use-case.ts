import { Injectable } from '@nestjs/common';
import {
    IMPORT_TEMPLATE_FILE_NAME,
    XLSX_MIME_TYPE,
    buildImportTemplate,
} from '@lib/data-import';

export interface DataImportTemplateFile {
    buffer: Buffer;
    fileName: string;
    mimeType: string;
}

/** Шаблон загрузки клиентов (xlsx). Без состояния и без Битрикса. */
@Injectable()
export class DataImportTemplateUseCase {
    async execute(): Promise<DataImportTemplateFile> {
        return {
            buffer: await buildImportTemplate(),
            fileName: IMPORT_TEMPLATE_FILE_NAME,
            mimeType: XLSX_MIME_TYPE,
        };
    }
}
