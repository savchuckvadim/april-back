import { Injectable, Logger } from '@nestjs/common';
import {
    buildImportWritePlan,
    DEFAULT_IMPORT_ACTION_CHOICE,
} from '@lib/data-import';
import { PBXService } from '@lib/pbx';
import {
    DATA_IMPORT_STATUS,
    DATA_IMPORT_WS_EVENTS,
} from '../constants/data-import.const';
import { DataImportNotifier } from '../services/data-import.notifier';
import {
    DataImportSettings,
    DataImportSettingsResolver,
} from '../services/data-import-settings.resolver';
import { DataImportSessionStore } from '../session/data-import-session.store';
import { DataImportWriteStore } from '../session/data-import-write.store';
import {
    DataImportWriteJobData,
    DataImportSlotRenew,
} from './data-import-write.job';
import {
    DataImportWriteSummary,
    emptyWriteSummary,
} from './data-import-write.types';
import { ImportBatchSender, ImportWriteBitrix } from './import-batch.sender';
import { ImportMergeReader } from './import-merge.reader';
import { ImportOriginLookup } from './import-origin.lookup';
import { runImportPreflight } from './import-preflight';
import { ImportRecovery } from './import-recovery';
import { ImportWriteEnd, ImportWriteSession } from './import-write.session';
import {
    applyWriteSteps,
    unrecognizedCompetitors,
    writeBellMessage,
    writeProgressOf,
} from './import-write-summary.util';

/** Ошибка, которую стоит показать человеку как есть. */
class DataImportWriteError extends Error {}

/**
 * Прогон записи одной загрузки (воркер очереди). Битрикс берётся внутри
 * прогона (pbx.init) и живёт только в нём — своего bitrix-состояния у
 * сервиса нет, поэтому @Injectable безопасен.
 */
@Injectable()
export class DataImportWriteRunner {
    private readonly logger = new Logger(DataImportWriteRunner.name);

    constructor(
        private readonly store: DataImportSessionStore,
        private readonly writeStore: DataImportWriteStore,
        private readonly settings: DataImportSettingsResolver,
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
        const [analysis, duplicates] = await Promise.all([
            this.store.getAnalysis(domain, importId),
            this.store.getDuplicates(domain, importId),
        ]);
        let summary: DataImportWriteSummary = emptyWriteSummary(0);
        let bitrix: ImportWriteBitrix | null = null;
        try {
            if (!analysis || !duplicates) {
                throw new DataImportWriteError(
                    'Разбор файла или проверка дублей не найдены (хранятся 7 дней) — загрузите файл заново',
                );
            }
            if (await this.store.isCancelRequested(domain, importId)) {
                await this.finish(job, 'cancelled', summary, null);
                return;
            }
            await this.store.patchSession(domain, importId, {
                status: DATA_IMPORT_STATUS.write_running,
                error: null,
            });
            await this.writeStore.touch(domain, importId);
            const init = await this.pbx.init(domain);
            bitrix = init.bitrix;
            const companies = analysis.companies;
            const preflight = await runImportPreflight({
                bitrix,
                portal: init.PortalModel,
                override: await this.settings.fieldMapOverride(domain),
                companies,
                addListVariants: true,
            });
            const options = session.writeOptions;
            const plans = buildImportWritePlan({
                companies,
                duplicates: duplicates.companies,
                choice: options?.choice ?? DEFAULT_IMPORT_ACTION_CHOICE,
                responsibleIds: options?.responsibleIds ?? [],
            });
            const previous = await this.writeStore.getSummary(domain, importId);
            summary = {
                ...(previous ?? emptyWriteSummary(companies.length)),
                companies: companies.length,
                failed: 0,
                errors: [],
                warnings: [],
                preflightWarnings: preflight.warnings,
                unrecognizedCompetitors: unrecognizedCompetitors(companies),
                finishedAt: null,
            };
            const sender = new ImportBatchSender(bitrix, settings.pauseMs);
            const recovery = new ImportRecovery(
                new ImportOriginLookup(sender, settings.batchSize),
                importId,
            );
            const written = await this.writeStore.getWritten(domain, importId);
            const inflight = new Set(
                await this.writeStore.getInflight(domain, importId),
            );
            const recovered = inflight.size
                ? await recovery.find(
                      plans
                          .filter(
                              p =>
                                  inflight.has(p.groupKey) &&
                                  !written.has(p.groupKey),
                          )
                          .map(plan => ({
                              plan,
                              company: companies[plan.index],
                          })),
                  )
                : new Map();
            const byKey = new Map(companies.map(c => [c.groupKey, c]));
            let done = written.size;
            const end = await new ImportWriteSession(
                {
                    importId,
                    companies,
                    plans,
                    map: preflight.map,
                    presets: preflight.presets,
                    written,
                    recovered,
                    batchSize: settings.batchSize,
                },
                sender,
                new ImportMergeReader(sender, settings.batchSize),
                recovery,
                {
                    isCancelled: () =>
                        this.store.isCancelRequested(domain, importId),
                    beforeBatch: keys =>
                        this.writeStore.setInflight(domain, importId, keys),
                    afterBatch: async steps => {
                        applyWriteSteps(summary, steps, byKey);
                        const marks = new Map(
                            steps.flatMap(step =>
                                step.written
                                    ? [[step.groupKey, step.written] as const]
                                    : [],
                            ),
                        );
                        await this.writeStore.markWritten(
                            domain,
                            importId,
                            marks,
                        );
                        await this.writeStore.setInflight(
                            domain,
                            importId,
                            null,
                        );
                        done += steps.length;
                        await this.progress(
                            job,
                            summary,
                            done,
                            sender.requests,
                        );
                        return renewSlot();
                    },
                },
            ).run();
            await this.finish(job, end, summary, bitrix);
        } catch (error) {
            await this.fail(job, error, summary, bitrix);
            if (!(error instanceof DataImportWriteError)) throw error;
        }
    }

    private async progress(
        job: DataImportWriteJobData,
        summary: DataImportWriteSummary,
        done: number,
        requests: number,
    ): Promise<void> {
        const { domain, importId } = job;
        const progress = writeProgressOf(summary, done, requests);
        await this.writeStore.saveProgress(domain, importId, progress);
        await this.writeStore.saveSummary(domain, importId, summary);
        this.notifier.notify(
            DATA_IMPORT_WS_EVENTS.WRITE_PROGRESS,
            {
                importId,
                domain,
                status: DATA_IMPORT_STATUS.write_running,
                progress,
            },
            job.socketId,
        );
    }

    private async finish(
        job: DataImportWriteJobData,
        end: ImportWriteEnd,
        summary: DataImportWriteSummary,
        bitrix: ImportWriteBitrix | null,
    ): Promise<void> {
        if (end === 'stopped') {
            await this.fail(
                job,
                new Error(
                    'Место загрузки в очереди потеряно — запустите продолжение',
                ),
                summary,
                bitrix,
            );
            return;
        }
        const { domain, importId } = job;
        const done = end === 'done';
        const status = done
            ? DATA_IMPORT_STATUS.write_done
            : DATA_IMPORT_STATUS.write_cancelled;
        summary.finishedAt = new Date().toISOString();
        await this.writeStore.saveSummary(domain, importId, summary);
        await this.store.patchSession(domain, importId, { status });
        this.logger.log(
            `${domain} ${importId}: запись ${end} — создано ${summary.created}, дописано ${summary.merged}, пропущено ${summary.skipped}, ошибок ${summary.failed}`,
        );
        this.notifier.notify(
            done
                ? DATA_IMPORT_WS_EVENTS.WRITE_DONE
                : DATA_IMPORT_WS_EVENTS.WRITE_CANCELLED,
            { importId, domain, status, summary },
            job.socketId,
        );
        await this.bell(
            job,
            bitrix,
            writeBellMessage(
                await this.fileName(job),
                summary,
                done ? 'done' : 'cancelled',
            ),
        );
    }

    private async fail(
        job: DataImportWriteJobData,
        error: unknown,
        summary: DataImportWriteSummary,
        bitrix: ImportWriteBitrix | null,
    ): Promise<void> {
        const { domain, importId } = job;
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`${domain} ${importId}: запись упала: ${message}`);
        summary.finishedAt = new Date().toISOString();
        await this.writeStore.saveSummary(domain, importId, summary);
        await this.store.patchSession(domain, importId, {
            status: DATA_IMPORT_STATUS.write_failed,
            error: message,
        });
        this.notifier.notify(
            DATA_IMPORT_WS_EVENTS.WRITE_ERROR,
            {
                importId,
                domain,
                status: DATA_IMPORT_STATUS.write_failed,
                message,
            },
            job.socketId,
        );
        await this.bell(
            job,
            bitrix,
            writeBellMessage(
                await this.fileName(job),
                summary,
                'failed',
                message,
            ),
        );
    }

    private async fileName(job: DataImportWriteJobData): Promise<string> {
        const session = await this.store.getSession(job.domain, job.importId);
        return session?.fileName ?? job.importId;
    }

    /** Колокольчик Битрикса запустившему; не вышло — только в лог. */
    private async bell(
        job: DataImportWriteJobData,
        bitrix: ImportWriteBitrix | null,
        message: string,
    ): Promise<void> {
        if (!bitrix) return;
        try {
            await bitrix.api.call('im.notify.system.add', {
                USER_ID: Number(job.requesterUserId),
                MESSAGE: message,
                TAG: `data-import:${job.importId}`,
            });
        } catch (error) {
            this.logger.warn(
                `${job.domain} ${job.importId}: уведомление не отправлено: ${(error as Error).message}`,
            );
        }
    }
}
