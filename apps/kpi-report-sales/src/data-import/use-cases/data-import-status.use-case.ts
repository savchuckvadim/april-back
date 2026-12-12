import { Injectable, NotFoundException } from '@nestjs/common';
import { DataImportStatusResponseDto } from '../dto/data-import-session.dto';
import { DataImportSessionStore } from '../session/data-import-session.store';
import { DataImportWriteStore } from '../session/data-import-write.store';
import { DataImportSession } from '../session/data-import-session.types';
import { toDataImportStatus } from '../session/data-import-session.view';

/** Текст 404: загрузки нет, устарела или чужого портала. */
export const DATA_IMPORT_NOT_FOUND =
    'Загрузка не найдена: она хранится 7 дней — загрузите файл заново.';

/** Текст 404: сессия есть, а разбора файла уже нет (истёк срок хранения). */
export const DATA_IMPORT_ANALYSIS_EXPIRED =
    'Разбор файла этой загрузки уже не хранится (он хранится 7 дней) — загрузите файл заново.';

/**
 * Состояние загрузки: статус, ход проверки, итог и страница совпадений.
 * Видят все сотрудники портала (решение владельца).
 */
@Injectable()
export class DataImportStatusUseCase {
    constructor(
        private readonly store: DataImportSessionStore,
        private readonly writeStore: DataImportWriteStore,
    ) {}

    async execute(
        domain: string,
        importId: string,
        page: { offset?: number; limit?: number } = {},
    ): Promise<DataImportStatusResponseDto> {
        const session = await this.requireSession(domain, importId);
        return this.view(session, page);
    }

    async requireSession(
        domain: string,
        importId: string,
    ): Promise<DataImportSession> {
        const session = await this.store.getSession(domain, importId);
        if (!session) throw new NotFoundException(DATA_IMPORT_NOT_FOUND);
        return session;
    }

    async view(
        session: DataImportSession,
        page: { offset?: number; limit?: number } = {},
    ): Promise<DataImportStatusResponseDto> {
        const { domain, importId } = session;
        const [progress, report, writeProgress, summary, rollback] =
            await Promise.all([
                this.store.getProgress(domain, importId),
                session.duplicates
                    ? this.store.getDuplicates(domain, importId)
                    : Promise.resolve(null),
                this.writeStore.getProgress(domain, importId),
                this.writeStore.getSummary(domain, importId),
                this.writeStore.getRollbackSummary(domain, importId),
            ]);
        return toDataImportStatus(session, progress, report, page, {
            progress: writeProgress,
            summary,
            rollback,
        });
    }
}
