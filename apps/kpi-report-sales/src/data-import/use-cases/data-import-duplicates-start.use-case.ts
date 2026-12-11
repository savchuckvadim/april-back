import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { JobNames, QueueDispatcherService, QueueNames } from '@/modules/queue';
import {
    DATA_IMPORT_ACTIVE_STATUSES,
    DATA_IMPORT_STATUS,
    dataImportDuplicatesJobId,
} from '../constants/data-import.const';
import { DataImportDuplicatesJobData } from '../duplicates/data-import-duplicates.job';
import { DataImportDuplicatesStartRequestDto } from '../dto/data-import-request.dto';
import { DataImportStatusResponseDto } from '../dto/data-import-session.dto';
import { DataImportSessionStore } from '../session/data-import-session.store';
import { DataImportStatusUseCase } from './data-import-status.use-case';

/**
 * Запуск проверки дублей: задача в очередь, ответ сразу (ход — по WS и
 * GET /data-import/:importId). Идущая или ждущая проверка не дублируется;
 * готовая перезапускается только с forceRefresh.
 */
@Injectable()
export class DataImportDuplicatesStartUseCase {
    constructor(
        private readonly store: DataImportSessionStore,
        private readonly status: DataImportStatusUseCase,
        private readonly queue: QueueDispatcherService,
    ) {}

    async execute(
        importId: string,
        dto: DataImportDuplicatesStartRequestDto,
    ): Promise<DataImportStatusResponseDto> {
        const session = await this.status.requireSession(dto.domain, importId);
        const active = DATA_IMPORT_ACTIVE_STATUSES.includes(session.status);
        const done = session.status === DATA_IMPORT_STATUS.duplicates_done;
        if (active || (done && dto.forceRefresh !== true)) {
            return this.status.view(session);
        }

        const runId = randomUUID();
        await this.store.setCancelRequested(dto.domain, importId, false);
        await this.store.saveProgress(dto.domain, importId, null);
        const queued = await this.store.patchSession(dto.domain, importId, {
            status: DATA_IMPORT_STATUS.duplicates_queued,
            duplicatesStartedByUserId: dto.requesterUserId,
            runId,
            error: null,
        });

        const job: DataImportDuplicatesJobData = {
            domain: dto.domain,
            importId,
            runId,
            requesterUserId: dto.requesterUserId,
            ...(dto.socketId ? { socketId: dto.socketId } : {}),
        };
        await this.queue.dispatch(
            QueueNames.KPI_DATA_IMPORT,
            JobNames.DATA_IMPORT_DUPLICATES,
            job,
            dataImportDuplicatesJobId(importId),
            { removeOnComplete: true, removeOnFail: true },
        );
        return this.status.view(queued ?? session);
    }
}
