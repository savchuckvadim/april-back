import { Injectable, Logger } from '@nestjs/common';
import {
    buildDuplicateQueries,
    buildImportDuplicatesReport,
} from '@lib/data-import';
import {
    BulkDuplicateCancelledError,
    BulkDuplicateProgress,
} from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';
import { BulkDuplicateSearchService } from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate-search.service';
import {
    DATA_IMPORT_PROGRESS_SAVE_MS,
    DATA_IMPORT_STATUS,
    DATA_IMPORT_WS_EVENTS,
} from '../constants/data-import.const';
import { DataImportNotifier } from '../services/data-import.notifier';
import {
    DataImportSettings,
    DataImportSettingsResolver,
} from '../services/data-import-settings.resolver';
import { dataImportPercent } from '../session/data-import-progress.util';
import { DataImportSessionStore } from '../session/data-import-session.store';
import { DataImportProgress } from '../session/data-import-session.types';
import { DataImportDuplicatesJobData } from './data-import-duplicates.job';

/**
 * Прогон проверки дублей одной загрузки (воркер очереди). Только чтение
 * Битрикса: bitrix-инстанс берёт {@link BulkDuplicateSearchService} внутри
 * вызова — здесь своего bitrix-состояния нет, поэтому @Injectable безопасен.
 */
@Injectable()
export class DataImportDuplicatesRunner {
    private readonly logger = new Logger(DataImportDuplicatesRunner.name);

    constructor(
        private readonly store: DataImportSessionStore,
        private readonly settings: DataImportSettingsResolver,
        private readonly bulk: BulkDuplicateSearchService,
        private readonly notifier: DataImportNotifier,
    ) {}

    async run(
        job: DataImportDuplicatesJobData,
        settings: DataImportSettings,
    ): Promise<void> {
        const { domain, importId } = job;
        const session = await this.store.getSession(domain, importId);
        if (!session || session.runId !== job.runId) {
            this.logger.log(`${domain} ${importId}: запуск устарел — пропуск`);
            return;
        }
        if (await this.store.isCancelRequested(domain, importId)) {
            await this.finishCancelled(job);
            return;
        }
        const analysis = await this.store.getAnalysis(domain, importId);
        if (!analysis) {
            await this.fail(
                job,
                new Error(
                    'Разбор файла не найден (хранится 7 дней) — загрузите файл заново',
                ),
            );
            return;
        }

        await this.store.patchSession(domain, importId, {
            status: DATA_IMPORT_STATUS.duplicates_running,
            error: null,
        });
        const queries = buildDuplicateQueries(analysis.companies);
        const companies = queries.length;
        let savedAt = 0;
        try {
            const result = await this.bulk.search(domain, queries, {
                batchSize: settings.batchSize,
                pauseMs: settings.pauseMs,
                legacyCompanyInnFields:
                    await this.settings.legacyCompanyInnFields(domain),
                isCancelled: () =>
                    this.store.isCancelRequested(domain, importId),
                onProgress: async step => {
                    const progress = this.progressOf(step, companies);
                    this.notifier.notify(
                        DATA_IMPORT_WS_EVENTS.DUPLICATES_PROGRESS,
                        {
                            importId,
                            domain,
                            status: DATA_IMPORT_STATUS.duplicates_running,
                            progress,
                        },
                        job.socketId,
                    );
                    if (Date.now() - savedAt < DATA_IMPORT_PROGRESS_SAVE_MS)
                        return;
                    savedAt = Date.now();
                    await this.store.saveProgress(domain, importId, progress);
                },
            });
            const report = buildImportDuplicatesReport(
                analysis.companies,
                result,
            );
            await this.store.saveDuplicates(domain, importId, report);
            await this.store.saveProgress(domain, importId, {
                phase: 'companies',
                percent: 100,
                done: result.stats.commands,
                total: result.stats.commands,
                companies,
                requests: result.stats.requests,
                updatedAt: new Date().toISOString(),
            });
            await this.store.patchSession(domain, importId, {
                status: DATA_IMPORT_STATUS.duplicates_done,
                duplicates: report.summary,
            });
            this.logger.log(
                `${domain} ${importId}: дубли проверены — компаний ${companies}, с совпадениями ${report.summary.withMatches}, запросов ${result.stats.requests}, ${Math.round(result.stats.durationMs / 1000)} с`,
            );
            this.notifier.notify(
                DATA_IMPORT_WS_EVENTS.DUPLICATES_DONE,
                {
                    importId,
                    domain,
                    status: DATA_IMPORT_STATUS.duplicates_done,
                    summary: report.summary,
                },
                job.socketId,
            );
        } catch (error) {
            if (error instanceof BulkDuplicateCancelledError) {
                await this.finishCancelled(job);
                return;
            }
            await this.fail(job, error);
            throw error;
        }
    }

    /** Остановлено по запросу: статус и событие. Повторный вызов безвреден. */
    async finishCancelled(job: DataImportDuplicatesJobData): Promise<void> {
        const { domain, importId } = job;
        await this.store.patchSession(domain, importId, {
            status: DATA_IMPORT_STATUS.cancelled,
        });
        this.notifier.notify(
            DATA_IMPORT_WS_EVENTS.DUPLICATES_CANCELLED,
            { importId, domain, status: DATA_IMPORT_STATUS.cancelled },
            job.socketId,
        );
    }

    /** Ошибка прогона: статус с текстом и событие. */
    async fail(
        job: DataImportDuplicatesJobData,
        error: unknown,
    ): Promise<void> {
        const { domain, importId } = job;
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(
            `${domain} ${importId}: проверка дублей упала: ${message}`,
        );
        await this.store.patchSession(domain, importId, {
            status: DATA_IMPORT_STATUS.duplicates_failed,
            error: message,
        });
        this.notifier.notify(
            DATA_IMPORT_WS_EVENTS.DUPLICATES_ERROR,
            {
                importId,
                domain,
                status: DATA_IMPORT_STATUS.duplicates_failed,
                message,
            },
            job.socketId,
        );
    }

    private progressOf(
        step: BulkDuplicateProgress,
        companies: number,
    ): DataImportProgress {
        return {
            phase: step.phase,
            percent: dataImportPercent(step),
            done: step.done,
            total: step.total,
            companies,
            requests: step.requests,
            updatedAt: new Date().toISOString(),
        };
    }
}
