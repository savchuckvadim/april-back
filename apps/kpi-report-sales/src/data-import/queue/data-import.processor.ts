import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { JobNames, QueueNames, resolveQueueConcurrency } from '@/modules/queue';
import {
    DATA_IMPORT_SLOT_MAX_RETRIES,
    DATA_IMPORT_SLOT_RETRY_DELAY_MS,
    DATA_IMPORT_STATUS,
    DATA_IMPORT_WORKER_CONCURRENCY_DEFAULT,
    DATA_IMPORT_WORKER_CONCURRENCY_ENV,
    dataImportDuplicatesJobId,
    dataImportJobId,
} from '../constants/data-import.const';
import { DataImportDuplicatesJobData } from '../duplicates/data-import-duplicates.job';
import { DataImportDuplicatesRunner } from '../duplicates/data-import-duplicates.runner';
import {
    DataImportSettings,
    DataImportSettingsResolver,
} from '../services/data-import-settings.resolver';
import { DataImportSessionStore } from '../session/data-import-session.store';
import { DataImportRollbackRunner } from '../write/data-import-rollback.runner';
import {
    DataImportSlotRenew,
    DataImportWriteJobData,
} from '../write/data-import-write.job';
import { DataImportWriteRunner } from '../write/data-import-write.runner';
import { DataImportSlotGate } from './data-import-slot.gate';
import { KPI_WORK } from '../../shared/constants/kpi-work.const';
import { KpiCallSource } from '../../shared/lib/kpi-call-source.decorator';

type AnyImportJobData = DataImportDuplicatesJobData | DataImportWriteJobData;

/** Задача Bull — только то, что нужно воркеру (тесты подменяют очередь). */
export type DataImportJob<
    T extends AnyImportJobData = DataImportDuplicatesJobData,
> = Pick<Job<T>, 'data'> & { queue: Pick<Job['queue'], 'add'> };

type SlotWork = (
    settings: DataImportSettings,
    renew: DataImportSlotRenew,
) => Promise<void>;

const CONCURRENCY = resolveQueueConcurrency(
    DATA_IMPORT_WORKER_CONCURRENCY_ENV,
    DATA_IMPORT_WORKER_CONCURRENCY_DEFAULT,
);

/**
 * Воркер «Загрузки данных» (очередь KPI_DATA_IMPORT, только kpi-report-sales):
 * проверка дублей, запись, откат. Каждая задача входит через
 * {@link DataImportSlotGate}: одна загрузка — не дважды, на портал — не
 * больше `data_import_max_parallel`. Место занято — задача перекладывается
 * с задержкой, ничего не выполняя.
 */
@Processor(QueueNames.KPI_DATA_IMPORT)
export class DataImportQueueProcessor {
    private readonly logger = new Logger(DataImportQueueProcessor.name);

    constructor(
        private readonly gate: DataImportSlotGate,
        private readonly settings: DataImportSettingsResolver,
        private readonly runner: DataImportDuplicatesRunner,
        private readonly store: DataImportSessionStore,
        private readonly writeRunner: DataImportWriteRunner,
        private readonly rollbackRunner: DataImportRollbackRunner,
    ) {}

    @Process({
        name: JobNames.DATA_IMPORT_DUPLICATES,
        concurrency: CONCURRENCY,
    })
    @KpiCallSource(KPI_WORK.dataImportDuplicates)
    async handleDuplicates(job: DataImportJob): Promise<void> {
        const { domain, importId, runId } = job.data;
        // Перекладка прошлого запуска (после отмены и перезапуска) — мимо.
        const session = await this.store.getSession(domain, importId);
        if (!session || session.runId !== runId) {
            this.logger.log(
                `${domain} ${importId}: запуск ${runId} устарел — пропуск`,
            );
            return;
        }
        await this.inSlot(job, {
            name: JobNames.DATA_IMPORT_DUPLICATES,
            jobId: retries => dataImportDuplicatesJobId(importId, retries),
            work: settings => this.runner.run(job.data, settings),
            cancelledWhileWaiting: async () => {
                if (!(await this.store.isCancelRequested(domain, importId)))
                    return false;
                await this.runner.finishCancelled(job.data);
                return true;
            },
            giveUp: message => this.runner.fail(job.data, new Error(message)),
        });
    }

    @Process({ name: JobNames.DATA_IMPORT_WRITE, concurrency: CONCURRENCY })
    @KpiCallSource(KPI_WORK.dataImportWrite)
    async handleWrite(
        job: DataImportJob<DataImportWriteJobData>,
    ): Promise<void> {
        await this.handleWriteLike(job, 'write', (settings, renew) =>
            this.writeRunner.run(job.data, settings, renew),
        );
    }

    @Process({ name: JobNames.DATA_IMPORT_ROLLBACK, concurrency: CONCURRENCY })
    @KpiCallSource(KPI_WORK.dataImportRollback)
    async handleRollback(
        job: DataImportJob<DataImportWriteJobData>,
    ): Promise<void> {
        await this.handleWriteLike(job, 'rollback', (settings, renew) =>
            this.rollbackRunner.run(job.data, settings, renew),
        );
    }

    private async handleWriteLike(
        job: DataImportJob<DataImportWriteJobData>,
        kind: 'write' | 'rollback',
        work: SlotWork,
    ): Promise<void> {
        const { domain, importId, runId } = job.data;
        const session = await this.store.getSession(domain, importId);
        if (!session || session.writeRunId !== runId) {
            this.logger.log(
                `${domain} ${importId}: ${kind} ${runId} устарел — пропуск`,
            );
            return;
        }
        await this.inSlot(job, {
            name:
                kind === 'write'
                    ? JobNames.DATA_IMPORT_WRITE
                    : JobNames.DATA_IMPORT_ROLLBACK,
            jobId: retries => dataImportJobId(kind, importId, runId, retries),
            work,
            cancelledWhileWaiting: () => Promise.resolve(false),
            giveUp: async message => {
                await this.store.patchSession(domain, importId, {
                    status:
                        kind === 'write'
                            ? DATA_IMPORT_STATUS.write_failed
                            : DATA_IMPORT_STATUS.rollback_failed,
                    error: message,
                });
            },
        });
    }

    /** Занять место; занято — переложить (до лимита перекладок). */
    private async inSlot<T extends AnyImportJobData>(
        job: DataImportJob<T>,
        how: {
            name: JobNames;
            jobId: (retries: number) => string;
            work: SlotWork;
            cancelledWhileWaiting: () => Promise<boolean>;
            giveUp: (message: string) => Promise<void>;
        },
    ): Promise<void> {
        const { domain, importId } = job.data;
        const settings = await this.settings.resolve(domain);
        const entered = await this.gate.enter(
            domain,
            importId,
            settings.maxParallel,
        );
        if (entered.status === 'acquired') {
            try {
                await how.work(settings, () => entered.slot.renew());
            } finally {
                await entered.slot.release();
            }
            return;
        }
        if (await how.cancelledWhileWaiting()) return;
        const retries = (job.data.slotRetries ?? 0) + 1;
        if (retries > DATA_IMPORT_SLOT_MAX_RETRIES) {
            await how.giveUp(
                'Очередь загрузок портала так и не освободилась — запустите ещё раз',
            );
            return;
        }
        this.logger.log(
            `${domain} ${importId}: место занято (${entered.reason}), перекладка #${retries}`,
        );
        await job.queue.add(
            how.name,
            { ...job.data, slotRetries: retries },
            {
                jobId: how.jobId(retries),
                delay: DATA_IMPORT_SLOT_RETRY_DELAY_MS,
                removeOnComplete: true,
                removeOnFail: true,
            },
        );
    }
}
