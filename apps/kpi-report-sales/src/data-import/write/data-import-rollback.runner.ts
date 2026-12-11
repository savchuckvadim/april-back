import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@lib/pbx';
import {
    DATA_IMPORT_STATUS,
    DATA_IMPORT_WS_EVENTS,
} from '../constants/data-import.const';
import { DataImportNotifier } from '../services/data-import.notifier';
import { DataImportSettings } from '../services/data-import-settings.resolver';
import { DataImportSessionStore } from '../session/data-import-session.store';
import { DataImportWriteStore } from '../session/data-import-write.store';
import {
    DataImportSlotRenew,
    DataImportWriteJobData,
} from './data-import-write.job';
import {
    DATA_IMPORT_MERGE_NOTE,
    DataImportRollbackSummary,
} from './data-import-write.types';
import { ImportBatchSender } from './import-batch.sender';
import { ImportOriginLookup } from './import-origin.lookup';
import { ImportRollbackSession } from './import-rollback.session';

/**
 * Прогон отката загрузки (воркер очереди): удаление созданного по метке
 * пачками с паузами. Bitrix-инстанс — только внутри прогона, у сервиса
 * своего bitrix-состояния нет (@Injectable безопасен).
 */
@Injectable()
export class DataImportRollbackRunner {
    private readonly logger = new Logger(DataImportRollbackRunner.name);

    constructor(
        private readonly store: DataImportSessionStore,
        private readonly writeStore: DataImportWriteStore,
        private readonly pbx: PBXService,
        private readonly notifier: DataImportNotifier,
    ) {}

    async run(
        job: DataImportWriteJobData,
        settings: DataImportSettings,
        renewSlot: DataImportSlotRenew,
    ): Promise<void> {
        const { domain, importId } = job;
        const session = await this.store.getSession(domain, importId);
        if (!session || session.writeRunId !== job.runId) return;
        try {
            const analysis = await this.store.getAnalysis(domain, importId);
            if (!analysis) {
                throw new Error(
                    'Разбор файла не найден (хранится 7 дней) — откат по нему невозможен',
                );
            }
            await this.store.patchSession(domain, importId, {
                status: DATA_IMPORT_STATUS.rollback_running,
                error: null,
            });
            await this.writeStore.touch(domain, importId);
            const { bitrix } = await this.pbx.init(domain);
            const sender = new ImportBatchSender(bitrix, settings.pauseMs);
            const result = await new ImportRollbackSession(
                importId,
                sender,
                new ImportOriginLookup(sender, settings.batchSize),
                settings.batchSize,
                {
                    afterBatch: async (done, total) => {
                        const progress = {
                            phase: 'rollback' as const,
                            percent: total
                                ? Math.min(99, Math.floor((done / total) * 100))
                                : 99,
                            done,
                            total,
                            created: 0,
                            merged: 0,
                            skipped: 0,
                            failed: 0,
                            requests: sender.requests,
                            updatedAt: new Date().toISOString(),
                        };
                        await this.writeStore.saveProgress(
                            domain,
                            importId,
                            progress,
                        );
                        this.notifier.notify(
                            DATA_IMPORT_WS_EVENTS.ROLLBACK_PROGRESS,
                            {
                                importId,
                                domain,
                                status: DATA_IMPORT_STATUS.rollback_running,
                                progress,
                            },
                            job.socketId,
                        );
                        return renewSlot();
                    },
                },
            ).run(analysis.companies);
            const summary: DataImportRollbackSummary = {
                ...result,
                note: DATA_IMPORT_MERGE_NOTE,
                finishedAt: new Date().toISOString(),
            };
            await this.writeStore.saveRollbackSummary(
                domain,
                importId,
                summary,
            );
            // Созданного больше нет: новая запись начнётся с начала.
            await this.writeStore.clearWritten(domain, importId);
            await this.writeStore.setInflight(domain, importId, null);
            await this.store.patchSession(domain, importId, {
                status: DATA_IMPORT_STATUS.rollback_done,
            });
            this.logger.log(
                `${domain} ${importId}: откат — контактов ${result.contactsDeleted}, компаний ${result.companiesDeleted}, реквизитов ${result.requisitesDeleted}, ошибок ${result.errors.length}`,
            );
            this.notifier.notify(
                DATA_IMPORT_WS_EVENTS.ROLLBACK_DONE,
                {
                    importId,
                    domain,
                    status: DATA_IMPORT_STATUS.rollback_done,
                    summary,
                },
                job.socketId,
            );
            await bitrix.api
                .call('im.notify.system.add', {
                    USER_ID: Number(job.requesterUserId),
                    MESSAGE:
                        `Откат загрузки «${session.fileName}» завершён: удалено компаний ${result.companiesDeleted}, ` +
                        `контактов ${result.contactsDeleted}. Дописанные поля существующих компаний не возвращаются.`,
                    TAG: `data-import:${importId}`,
                })
                .catch(() => undefined);
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.error(`${domain} ${importId}: откат упал: ${message}`);
            await this.store.patchSession(domain, importId, {
                status: DATA_IMPORT_STATUS.rollback_failed,
                error: message,
            });
            this.notifier.notify(
                DATA_IMPORT_WS_EVENTS.ROLLBACK_ERROR,
                {
                    importId,
                    domain,
                    status: DATA_IMPORT_STATUS.rollback_failed,
                    message,
                },
                job.socketId,
            );
        }
    }
}
