import { Injectable } from '@nestjs/common';
import { DATA_IMPORT_LIST_LIMIT } from '../constants/data-import.const';
import {
    DataImportListItemDto,
    DataImportListResponseDto,
} from '../dto/data-import-list.dto';
import { DataImportSessionStore } from '../session/data-import-session.store';
import { DataImportWriteStore } from '../session/data-import-write.store';
import { recodeUploadFileName } from '../services/upload-file-name.util';

/**
 * Все загрузки портала (кто, когда, состояние, %, штуки) — видят все
 * сотрудники портала (решение владельца). Индекс — sorted set в Redis;
 * истёкшие сессии вычищаются из индекса при чтении.
 */
@Injectable()
export class DataImportListUseCase {
    constructor(
        private readonly store: DataImportSessionStore,
        private readonly writeStore: DataImportWriteStore,
    ) {}

    async execute(domain: string): Promise<DataImportListResponseDto> {
        const ids = await this.writeStore.listIndex(
            domain,
            DATA_IMPORT_LIST_LIMIT,
        );
        const items: DataImportListItemDto[] = [];
        const gone: string[] = [];
        for (const importId of ids) {
            const session = await this.store.getSession(domain, importId);
            if (!session) {
                gone.push(importId);
                continue;
            }
            const [progress, summary] = await Promise.all([
                this.writeStore.getProgress(domain, importId),
                this.writeStore.getSummary(domain, importId),
            ]);
            items.push({
                importId,
                // Загрузки до 12.12.2026 сохранены с именем в latin1.
                fileName: recodeUploadFileName(session.fileName),
                createdByUserId: session.createdByUserId,
                writeStartedByUserId: session.writeStartedByUserId ?? null,
                createdAt: session.createdAt,
                updatedAt: session.updatedAt,
                status: session.status,
                totals: session.totals,
                percent: progress?.percent ?? null,
                created: summary?.created ?? 0,
                merged: summary?.merged ?? 0,
                skipped: summary?.skipped ?? 0,
                failed: summary?.failed ?? 0,
                error: session.error,
            });
        }
        await this.writeStore.removeFromIndex(domain, gone);
        return { items };
    }
}
