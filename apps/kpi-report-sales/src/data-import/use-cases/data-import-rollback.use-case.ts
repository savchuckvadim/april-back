import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { JobNames, QueueDispatcherService, QueueNames } from '@/modules/queue';
import {
    DATA_IMPORT_ROLLBACK_ACTIVE_STATUSES,
    DATA_IMPORT_STATUS,
    DATA_IMPORT_WRITE_ACTIVE_STATUSES,
    dataImportJobId,
} from '../constants/data-import.const';
import { DataImportStatusResponseDto } from '../dto/data-import-session.dto';
import { DataImportRollbackRequestDto } from '../dto/data-import-write-request.dto';
import { DataImportAccessService } from '../services/data-import-access.service';
import { DataImportSessionStore } from '../session/data-import-session.store';
import { DataImportWriteJobData } from '../write/data-import-write.job';
import { DataImportStatusUseCase } from './data-import-status.use-case';

export const DATA_IMPORT_ROLLBACK_FORBIDDEN =
    'Откатить загрузку может только её автор (тот, кто загрузил файл) и суперпользователь April.';
export const DATA_IMPORT_ROLLBACK_WRITE_RUNNING =
    'Идёт запись — сначала остановите её, затем откатывайте.';
export const DATA_IMPORT_ROLLBACK_NOTHING =
    'Запись этой загрузки не запускалась — откатывать нечего.';

/**
 * Откат загрузки: задача в очередь, ответ сразу. Удаляются только
 * сущности с меткой этой загрузки; дописанные поля и перезаписанная сумма
 * существующих компаний не возвращаются. Повторный откат безвреден (ищется по
 * метке).
 */
@Injectable()
export class DataImportRollbackUseCase {
    constructor(
        private readonly store: DataImportSessionStore,
        private readonly status: DataImportStatusUseCase,
        private readonly access: DataImportAccessService,
        private readonly queue: QueueDispatcherService,
    ) {}

    async execute(
        importId: string,
        dto: DataImportRollbackRequestDto,
    ): Promise<DataImportStatusResponseDto> {
        const { domain, requesterUserId } = dto;
        const session = await this.status.requireSession(domain, importId);
        await this.access.assertCanManage(
            session,
            requesterUserId,
            DATA_IMPORT_ROLLBACK_FORBIDDEN,
        );
        if (DATA_IMPORT_ROLLBACK_ACTIVE_STATUSES.includes(session.status)) {
            return this.status.view(session);
        }
        if (DATA_IMPORT_WRITE_ACTIVE_STATUSES.includes(session.status)) {
            throw new ConflictException(DATA_IMPORT_ROLLBACK_WRITE_RUNNING);
        }
        if (!session.writeRunId) {
            throw new ConflictException(DATA_IMPORT_ROLLBACK_NOTHING);
        }
        const runId = randomUUID();
        const queued = await this.store.patchSession(domain, importId, {
            status: DATA_IMPORT_STATUS.rollback_queued,
            rollbackStartedByUserId: requesterUserId,
            writeRunId: runId,
            error: null,
        });
        const job: DataImportWriteJobData = {
            domain,
            importId,
            runId,
            requesterUserId,
            ...(dto.socketId ? { socketId: dto.socketId } : {}),
        };
        await this.queue.dispatch(
            QueueNames.KPI_DATA_IMPORT,
            JobNames.DATA_IMPORT_ROLLBACK,
            job,
            dataImportJobId('rollback', importId, runId),
            { removeOnComplete: true, removeOnFail: true },
        );
        return this.status.view(queued ?? session);
    }
}
