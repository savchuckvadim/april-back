import { Injectable, NotFoundException } from '@nestjs/common';
import { DataImportSavedPreviewResponseDto } from '../dto/data-import-upload-response.dto';
import { DataImportSessionStore } from '../session/data-import-session.store';
import { fromStoredPreview } from '../session/data-import-stored-preview.util';
import { DataImportStatusUseCase } from './data-import-status.use-case';

/** Текст 404: загрузка есть, а предпросмотра уже нет. */
export const DATA_IMPORT_PREVIEW_UNAVAILABLE =
    'Предпросмотр этой загрузки недоступен: разбор файла уже не хранится (он хранится 7 дней) — загрузите файл заново, чтобы его увидеть.';

/**
 * Предпросмотр сохранённой загрузки — тот же, что отдала загрузка файла:
 * сводка, колонки, конкуренты, замечания по строкам, первые компании.
 * В Битрикс не ходит, файл заново не разбирает.
 */
@Injectable()
export class DataImportSavedPreviewUseCase {
    constructor(
        private readonly store: DataImportSessionStore,
        private readonly status: DataImportStatusUseCase,
    ) {}

    async execute(
        domain: string,
        importId: string,
    ): Promise<DataImportSavedPreviewResponseDto> {
        await this.status.requireSession(domain, importId);
        const [preview, analysis] = await Promise.all([
            this.store.getPreview(domain, importId),
            this.store.getAnalysis(domain, importId),
        ]);
        if (!preview || !analysis) {
            throw new NotFoundException(DATA_IMPORT_PREVIEW_UNAVAILABLE);
        }
        return { ...fromStoredPreview(preview, analysis), importId };
    }
}
