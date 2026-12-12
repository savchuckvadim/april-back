import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { DATA_IMPORT_STATUS } from '../constants/data-import.const';
import { DataImportUploadResponseDto } from '../dto/data-import-session.dto';
import { DataImportSettingsResolver } from '../services/data-import-settings.resolver';
import { DataImportSessionStore } from '../session/data-import-session.store';
import { DataImportWriteStore } from '../session/data-import-write.store';
import {
    DataImportPreviousUpload,
    DataImportSession,
} from '../session/data-import-session.types';
import { toStoredPreview } from '../session/data-import-stored-preview.util';
import {
    DataImportPreviewUseCase,
    DataImportUpload,
} from './data-import-preview.use-case';
import { recodeUploadFileName } from '../services/upload-file-name.util';

/** Номер загрузки: 32 hex без дефисов (в ORIGIN_ID разделитель — «:»). */
export const newImportId = (): string => randomUUID().replace(/-/g, '');

/**
 * Загрузка файла: предпросмотр + сессия загрузки в Redis (разбор файла,
 * кто и когда загрузил, отпечаток sha256). Тот же файл на портале уже
 * загружали — ответ говорит когда и под каким номером. В Битрикс не ходит.
 */
@Injectable()
export class DataImportUploadUseCase {
    private readonly logger = new Logger(DataImportUploadUseCase.name);

    constructor(
        private readonly preview: DataImportPreviewUseCase,
        private readonly settings: DataImportSettingsResolver,
        private readonly store: DataImportSessionStore,
        private readonly writeStore: DataImportWriteStore,
    ) {}

    async execute(
        input: { domain: string; requesterUserId: string },
        file: DataImportUpload | undefined,
    ): Promise<DataImportUploadResponseDto> {
        const { domain, requesterUserId } = input;
        const { maxRows } = await this.settings.resolve(domain);
        const { analysis, preview } = await this.preview.analyze(
            domain,
            file,
            maxRows,
        );
        // analyze уже проверил, что файл есть.
        const upload = file as DataImportUpload;
        const fileSha256 = createHash('sha256')
            .update(upload.buffer)
            .digest('hex');
        const previousUpload = await this.findPrevious(domain, fileSha256);

        const now = new Date().toISOString();
        const session: DataImportSession = {
            importId: newImportId(),
            domain,
            createdByUserId: requesterUserId,
            fileName: recodeUploadFileName(upload.originalname),
            fileSize: upload.size,
            fileSha256,
            createdAt: now,
            totals: {
                rows: preview.totals.rows,
                companies: preview.totals.companies,
                contacts: preview.totals.contacts,
            },
            status: DATA_IMPORT_STATUS.uploaded,
            updatedAt: now,
            duplicatesStartedByUserId: null,
            runId: null,
            duplicates: null,
            error: null,
        };
        await this.store.saveAnalysis(domain, session.importId, {
            companies: analysis.companies,
            issues: analysis.issues,
        });
        // Предпросмотр — для повторного открытия загрузки (GET …/preview).
        await this.store.savePreview(
            domain,
            session.importId,
            toStoredPreview(preview),
        );
        await this.store.saveSession(session);
        // Список загрузок портала видят все сотрудники (GET data-import).
        await this.writeStore.addToIndex(
            domain,
            session.importId,
            session.createdAt,
        );
        await this.store.rememberFingerprint(
            domain,
            fileSha256,
            session.importId,
        );
        this.logger.log(
            `Загрузка ${domain} ${session.importId}: «${session.fileName}», компаний ${session.totals.companies}` +
                (previousUpload ? `, повтор ${previousUpload.importId}` : ''),
        );
        return { ...preview, importId: session.importId, previousUpload };
    }

    private async findPrevious(
        domain: string,
        fileSha256: string,
    ): Promise<DataImportPreviousUpload | null> {
        const importId = await this.store.findByFingerprint(domain, fileSha256);
        if (!importId) return null;
        const session = await this.store.getSession(domain, importId);
        if (!session) return null;
        return {
            importId,
            uploadedAt: session.createdAt,
            fileName: recodeUploadFileName(session.fileName),
            uploadedByUserId: session.createdByUserId,
        };
    }
}
