import { Process, Processor } from '@nestjs/bull';
import { Job } from 'bull';
import { QueueNames } from '@/modules/queue';
import {
    KPI_TASK_STORE_JOB_NAME,
    type KpiTaskStoreJob,
} from '@lib/kpi-task-store';
import { KpiTaskStoreJobRunner } from '../services/task-store-job.runner';

/**
 * Воркер очереди хранилища задач (`QueueNames.KPI_TASK_STORE`, только
 * kpi-report-sales): ОДИН обработчик, concurrency 1 — один проход за раз
 * на инстанс. Без `this.bitrix`: каждый проход сам делает
 * `PBXService.init(domain)` и передаёт инстанс читателям.
 */
@Processor(QueueNames.KPI_TASK_STORE)
export class KpiTaskStoreQueueProcessor {
    constructor(private readonly runner: KpiTaskStoreJobRunner) {}

    @Process({ name: KPI_TASK_STORE_JOB_NAME, concurrency: 1 })
    async handle(job: Job<KpiTaskStoreJob>): Promise<void> {
        await this.runner.run(job.data);
    }
}
