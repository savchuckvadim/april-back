import type {
    ImportActionChoice,
    ImportAnalysis,
    ImportDuplicatesReport,
    ImportDuplicatesSummary,
    ImportPreview,
} from '@lib/data-import';
import type { BulkDuplicatePhase } from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';
import { DataImportStatus } from '../constants/data-import.const';

/** Сессия загрузки: кто, что, когда и в каком она состоянии. */
export interface DataImportSession {
    importId: string;
    domain: string;
    /** Bitrix-id сотрудника, загрузившего файл. */
    createdByUserId: string;
    fileName: string;
    fileSize: number;
    /** sha256 файла — узнать повторную загрузку. */
    fileSha256: string;
    /** ISO-время загрузки. */
    createdAt: string;
    totals: { rows: number; companies: number; contacts: number };
    status: DataImportStatus;
    /** ISO-время последней смены статуса. */
    updatedAt: string;
    /** Кто запустил проверку дублей — ему же идут WS-события. */
    duplicatesStartedByUserId: string | null;
    /** Номер текущего запуска проверки (сверяется воркером). */
    runId: string | null;
    /** Итог проверки дублей (без списка компаний). */
    duplicates: ImportDuplicatesSummary | null;
    /** Текст ошибки последнего прогона. */
    error: string | null;
    /** Кто запустил запись (первым или продолжением) — ему итог в колокольчик. */
    writeStartedByUserId?: string | null;
    /** Номер текущего запуска записи/отката (сверяется воркером). */
    writeRunId?: string | null;
    /** Параметры записи последнего запуска. */
    writeOptions?: DataImportWriteOptions | null;
    /** Кто запустил откат. */
    rollbackStartedByUserId?: string | null;
}

/** Параметры записи: кому и что делать с дублями. */
export interface DataImportWriteOptions {
    responsibleIds: number[];
    choice: ImportActionChoice;
    socketId?: string;
}

/** Ход проверки дублей (пишет только воркер). */
export interface DataImportProgress {
    phase: BulkDuplicatePhase;
    /** 0–100 по всем фазам. */
    percent: number;
    /** Команд отправлено / всего в текущей фазе. */
    done: number;
    total: number;
    /** Компаний в проверке. */
    companies: number;
    requests: number;
    /** ISO-время отметки. */
    updatedAt: string;
}

/** Что из разбора файла нужно следующим шагам (дубли, запись). */
export type DataImportStoredAnalysis = Pick<
    ImportAnalysis,
    'companies' | 'issues'
>;

/**
 * Предпросмотр файла для повторного открытия загрузки. Замечания по строкам
 * не дублируются — они уже лежат в разборе (DataImportStoredAnalysis).
 */
export type DataImportStoredPreview = Omit<ImportPreview, 'issues'>;

export type { ImportDuplicatesReport };

/** Ранее загруженный такой же файл (по sha256). */
export interface DataImportPreviousUpload {
    importId: string;
    uploadedAt: string;
    fileName: string;
    uploadedByUserId: string;
}
