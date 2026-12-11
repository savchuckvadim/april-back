import { Injectable } from '@nestjs/common';
import {
    DATA_IMPORT_ACTIVE_STATUSES,
    DATA_IMPORT_STATUS,
    DATA_IMPORT_WRITE_ACTIVE_STATUSES,
    DATA_IMPORT_WS_EVENTS,
    DataImportStatus,
    DataImportWsEvent,
} from '../constants/data-import.const';
import { DataImportActorRequestDto } from '../dto/data-import-request.dto';
import { DataImportStatusResponseDto } from '../dto/data-import-session.dto';
import { DataImportAccessService } from '../services/data-import-access.service';
import { DataImportNotifier } from '../services/data-import.notifier';
import { DataImportSessionStore } from '../session/data-import-session.store';
import { DataImportStatusUseCase } from './data-import-status.use-case';

export const DATA_IMPORT_CANCEL_FORBIDDEN =
    'Остановить загрузку может только тот, кто загрузил файл, запустил ' +
    'проверку или запись, и суперпользователь April.';

/** Ждущая очереди задача → в какое состояние её снимаем и каким событием. */
const QUEUED_CANCEL: Partial<
    Record<
        DataImportStatus,
        { status: DataImportStatus; event: DataImportWsEvent }
    >
> = {
    [DATA_IMPORT_STATUS.duplicates_queued]: {
        status: DATA_IMPORT_STATUS.cancelled,
        event: DATA_IMPORT_WS_EVENTS.DUPLICATES_CANCELLED,
    },
    [DATA_IMPORT_STATUS.write_queued]: {
        status: DATA_IMPORT_STATUS.write_cancelled,
        event: DATA_IMPORT_WS_EVENTS.WRITE_CANCELLED,
    },
};

/**
 * Остановка проверки дублей или записи. Останавливать — только свои;
 * суперпользователь вендора (vendor_super_users) — любые. Ждущая очереди
 * задача снимается сразу; идущая — флагом, воркер видит его перед
 * следующей пачкой. Остановленную запись можно продолжить. Откат не
 * останавливается: недоделанный откат хуже доделанного.
 */
@Injectable()
export class DataImportCancelUseCase {
    constructor(
        private readonly store: DataImportSessionStore,
        private readonly status: DataImportStatusUseCase,
        private readonly access: DataImportAccessService,
        private readonly notifier: DataImportNotifier,
    ) {}

    async execute(
        importId: string,
        dto: DataImportActorRequestDto,
    ): Promise<DataImportStatusResponseDto> {
        const { domain, requesterUserId } = dto;
        const session = await this.status.requireSession(domain, importId);
        await this.access.assertCanManage(
            session,
            requesterUserId,
            DATA_IMPORT_CANCEL_FORBIDDEN,
        );
        const active = [
            ...DATA_IMPORT_ACTIVE_STATUSES,
            ...DATA_IMPORT_WRITE_ACTIVE_STATUSES,
        ];
        if (!active.includes(session.status)) {
            return this.status.view(session);
        }

        await this.store.setCancelRequested(domain, importId, true);
        const queued = QUEUED_CANCEL[session.status];
        if (!queued) return this.status.view(session);
        const cancelled = await this.store.patchSession(domain, importId, {
            status: queued.status,
        });
        this.notifier.notify(queued.event, {
            importId,
            domain,
            status: queued.status,
        });
        return this.status.view(cancelled ?? session);
    }
}
