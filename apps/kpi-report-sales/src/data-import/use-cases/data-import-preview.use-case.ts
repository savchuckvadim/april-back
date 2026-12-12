import {
    BadRequestException,
    Injectable,
    Logger,
    PayloadTooLargeException,
} from '@nestjs/common';
import {
    DataImportError,
    ImportAnalysis,
    analyzeImportFile,
    buildImportPreview,
} from '@lib/data-import';
import {
    DATA_IMPORT_MAX_FILE_BYTES,
    DATA_IMPORT_MAX_ROWS,
    DATA_IMPORT_PREVIEW_COMPANIES,
} from '../constants/data-import.const';
import { DataImportPreviewResponseDto } from '../dto/data-import-preview-response.dto';
import { recodeUploadFileName } from '../services/upload-file-name.util';

/** Загруженный файл — ровно то, что нужно разбору (без типов Express). */
export interface DataImportUpload {
    buffer: Buffer;
    originalname: string;
    size: number;
}

/** Разбор файла и его предпросмотр. */
export interface DataImportPreviewResult {
    analysis: ImportAnalysis;
    preview: DataImportPreviewResponseDto;
}

/**
 * Предпросмотр загрузки: файл → компании, контакты, замечания.
 * В Битрикс не ходит; состояния нет — @Injectable безопасен.
 * Ошибки файла (формат, нет колонки, слишком много строк) — 400
 * с текстом для человека.
 */
@Injectable()
export class DataImportPreviewUseCase {
    private readonly logger = new Logger(DataImportPreviewUseCase.name);

    async execute(
        domain: string,
        file: DataImportUpload | undefined,
    ): Promise<DataImportPreviewResponseDto> {
        return (await this.analyze(domain, file)).preview;
    }

    /** Разбор + предпросмотр; maxRows — лимит портала (настройка). */
    async analyze(
        domain: string,
        file: DataImportUpload | undefined,
        maxRows: number = DATA_IMPORT_MAX_ROWS,
    ): Promise<DataImportPreviewResult> {
        if (!file?.buffer?.length) {
            throw new BadRequestException(
                'Загрузите файл с клиентами (.xlsx или .csv).',
            );
        }
        if (file.size > DATA_IMPORT_MAX_FILE_BYTES) {
            throw new PayloadTooLargeException(
                'Файл больше 10 МБ — разбейте его на части.',
            );
        }

        try {
            const analysis = await analyzeImportFile({
                buffer: file.buffer,
                fileName: recodeUploadFileName(file.originalname),
                maxRows,
            });
            const preview = buildImportPreview(
                analysis,
                DATA_IMPORT_PREVIEW_COMPANIES,
            );
            this.logger.log(
                `Предпросмотр загрузки ${domain}: «${recodeUploadFileName(file.originalname)}», строк ${preview.totals.rows}, ` +
                    `компаний ${preview.totals.companies}, контактов ${preview.totals.contacts}`,
            );
            return { analysis, preview };
        } catch (error: unknown) {
            if (error instanceof DataImportError) {
                throw new BadRequestException(error.message);
            }
            throw error;
        }
    }
}
