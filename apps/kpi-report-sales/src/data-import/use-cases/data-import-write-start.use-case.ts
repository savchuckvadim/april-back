import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
    DEFAULT_IMPORT_ACTION_CHOICE,
    ImportActionChoice,
} from '@lib/data-import';
import { PBXService } from '@lib/pbx';
import { JobNames, QueueDispatcherService, QueueNames } from '@/modules/queue';
import {
    DATA_IMPORT_ROLLBACK_ACTIVE_STATUSES,
    DATA_IMPORT_STATUS,
    DATA_IMPORT_WRITE_ACTIVE_STATUSES,
    DATA_IMPORT_WRITE_STARTABLE_STATUSES,
    dataImportJobId,
} from '../constants/data-import.const';
import { DataImportWriteStartResponseDto } from '../dto/data-import-list.dto';
import { DataImportWriteStartRequestDto } from '../dto/data-import-write-request.dto';
import {
    DATA_IMPORT_START_FORBIDDEN,
    DataImportAccessService,
} from '../services/data-import-access.service';
import { DataImportSettingsResolver } from '../services/data-import-settings.resolver';
import { DataImportSessionStore } from '../session/data-import-session.store';
import { DataImportStoredAnalysis } from '../session/data-import-session.types';
import { DataImportWriteStore } from '../session/data-import-write.store';
import { DataImportWriteJobData } from '../write/data-import-write.job';
import { runImportPreflight } from '../write/import-preflight';
import { DataImportStatusUseCase } from './data-import-status.use-case';

export const DATA_IMPORT_WRITE_NOT_READY =
    'Запись доступна после проверки дублей: запустите проверку и дождитесь итога.';
export const DATA_IMPORT_ROLLBACK_RUNNING =
    'Идёт откат загрузки — запись можно запустить после него.';

/**
 * Запуск записи загрузки в Битрикс (или продолжение — тот же вызов).
 * Preflight прямо в ручке: какие колонки пропустятся, есть ли шаблоны
 * реквизитов, — человек видит это сразу. Сама запись — в очереди.
 */
@Injectable()
export class DataImportWriteStartUseCase {
    private readonly logger = new Logger(DataImportWriteStartUseCase.name);

    constructor(
        private readonly store: DataImportSessionStore,
        private readonly writeStore: DataImportWriteStore,
        private readonly status: DataImportStatusUseCase,
        private readonly queue: QueueDispatcherService,
        private readonly settings: DataImportSettingsResolver,
        private readonly pbx: PBXService,
        private readonly access: DataImportAccessService,
    ) {}

    async execute(
        importId: string,
        dto: DataImportWriteStartRequestDto,
    ): Promise<DataImportWriteStartResponseDto> {
        const { domain } = dto;
        const session = await this.status.requireSession(domain, importId);
        // Автор загрузки или суперпользователь (решение владельца 12.12.2026).
        await this.access.assertCanManage(
            session,
            dto.requesterUserId,
            DATA_IMPORT_START_FORBIDDEN,
        );
        if (DATA_IMPORT_WRITE_ACTIVE_STATUSES.includes(session.status)) {
            return { status: await this.status.view(session), warnings: [] };
        }
        if (DATA_IMPORT_ROLLBACK_ACTIVE_STATUSES.includes(session.status)) {
            throw new ConflictException(DATA_IMPORT_ROLLBACK_RUNNING);
        }
        const analysis = await this.store.getAnalysis(domain, importId);
        if (
            !DATA_IMPORT_WRITE_STARTABLE_STATUSES.includes(session.status) ||
            !session.duplicates ||
            !analysis
        ) {
            throw new ConflictException(DATA_IMPORT_WRITE_NOT_READY);
        }
        const limits = await this.settings.resolve(domain);
        if (session.totals.rows > limits.maxRows) {
            throw new ConflictException(
                `В загрузке ${session.totals.rows} строк — больше лимита портала ${limits.maxRows}. Разбейте файл на части.`,
            );
        }
        const warnings = await this.preflight(domain, analysis);

        const runId = randomUUID();
        await this.store.setCancelRequested(domain, importId, false);
        const queued = await this.store.patchSession(domain, importId, {
            status: DATA_IMPORT_STATUS.write_queued,
            writeStartedByUserId: dto.requesterUserId,
            writeRunId: runId,
            writeOptions: {
                responsibleIds: [...new Set(dto.responsibleIds)],
                choice: this.choiceOf(dto),
                ...(dto.socketId ? { socketId: dto.socketId } : {}),
            },
            error: null,
        });
        await this.writeStore.addToIndex(domain, importId, session.createdAt);
        const job: DataImportWriteJobData = {
            domain,
            importId,
            runId,
            requesterUserId: dto.requesterUserId,
            ...(dto.socketId ? { socketId: dto.socketId } : {}),
        };
        await this.queue.dispatch(
            QueueNames.KPI_DATA_IMPORT,
            JobNames.DATA_IMPORT_WRITE,
            job,
            dataImportJobId('write', importId, runId),
            { removeOnComplete: true, removeOnFail: true },
        );
        return { status: await this.status.view(queued ?? session), warnings };
    }

    private choiceOf(dto: DataImportWriteStartRequestDto): ImportActionChoice {
        const actions = dto.actions;
        return {
            newCompanies:
                actions?.newCompanies ??
                DEFAULT_IMPORT_ACTION_CHOICE.newCompanies,
            matchedCompanies:
                actions?.matchedCompanies ??
                DEFAULT_IMPORT_ACTION_CHOICE.matchedCompanies,
            overrides: Object.fromEntries(
                (actions?.overrides ?? []).map(item => [
                    item.groupKey,
                    item.action,
                ]),
            ),
        };
    }

    /** Поля портала и шаблоны реквизитов; портал не ответил — запись всё равно в очередь. */
    private async preflight(
        domain: string,
        analysis: DataImportStoredAnalysis,
    ): Promise<string[]> {
        try {
            const { bitrix, PortalModel } = await this.pbx.init(domain);
            const result = await runImportPreflight({
                bitrix,
                portal: PortalModel,
                override: await this.settings.fieldMapOverride(domain),
                companies: analysis.companies,
                addListVariants: false,
            });
            return result.warnings;
        } catch (error) {
            this.logger.warn(
                `${domain}: preflight не выполнен: ${(error as Error).message}`,
            );
            return [
                'Поля портала сейчас не проверены (портал не ответил) — проверка повторится перед записью.',
            ];
        }
    }
}
