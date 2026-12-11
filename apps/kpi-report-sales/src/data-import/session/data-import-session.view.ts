import type { DataImportStatusResponseDto } from '../dto/data-import-session.dto';
import {
    DataImportProgress,
    DataImportSession,
    ImportDuplicatesReport,
} from './data-import-session.types';
import type {
    DataImportRollbackSummary,
    DataImportWriteProgress,
    DataImportWriteSummary,
} from '../write/data-import-write.types';

/** Запись и откат загрузки для ответа. */
export interface DataImportWriteState {
    progress: DataImportWriteProgress | null;
    summary: DataImportWriteSummary | null;
    rollback: DataImportRollbackSummary | null;
}

export const EMPTY_WRITE_STATE: DataImportWriteState = {
    progress: null,
    summary: null,
    rollback: null,
};

/** Страница списка совпадений по умолчанию. */
export const DATA_IMPORT_MATCHES_PAGE_DEFAULT = 100;

/**
 * Сессия → ответ интерфейсу. Служебное (отпечаток файла, номер запуска)
 * наружу не отдаётся.
 */
export function toDataImportStatus(
    session: DataImportSession,
    progress: DataImportProgress | null,
    report: ImportDuplicatesReport | null,
    page: { offset?: number; limit?: number } = {},
    write: DataImportWriteState = EMPTY_WRITE_STATE,
): DataImportStatusResponseDto {
    const offset = page.offset ?? 0;
    const limit = page.limit ?? DATA_IMPORT_MATCHES_PAGE_DEFAULT;
    return {
        session: {
            importId: session.importId,
            domain: session.domain,
            createdByUserId: session.createdByUserId,
            fileName: session.fileName,
            fileSize: session.fileSize,
            createdAt: session.createdAt,
            totals: session.totals,
            status: session.status,
            updatedAt: session.updatedAt,
            duplicatesStartedByUserId: session.duplicatesStartedByUserId,
            writeStartedByUserId: session.writeStartedByUserId ?? null,
            rollbackStartedByUserId: session.rollbackStartedByUserId ?? null,
            duplicates: session.duplicates,
            error: session.error,
        },
        progress,
        duplicates: report
            ? {
                  total: report.companies.length,
                  offset,
                  limit,
                  companies: report.companies.slice(offset, offset + limit),
              }
            : null,
        write,
    };
}
