import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { QueueNames } from '@/modules/queue';
import {
    KPI_TASK_STORE_JOB_NAME,
    KPI_TASK_STORE_LOG_TAG,
    type KpiTaskStoreJob,
} from '@lib/kpi-task-store';
import { KpiTaskStoreJobRunner } from '../services/task-store-job.runner';
import { KPI_WORK } from '../../shared/constants/kpi-work.const';
import { KpiCallSource } from '../../shared/lib/kpi-call-source.decorator';

/**
 * Воркер очереди хранилища задач (`QueueNames.KPI_TASK_STORE`, только
 * kpi-report-sales): ОДИН обработчик, concurrency 1 — один проход за раз
 * на инстанс. Без `this.bitrix`: каждый проход сам делает
 * `PBXService.init(domain)` и передаёт инстанс читателям. Сбой вне прохода
 * (настройки, Redis полосы) — предупреждение в журнал; повторов у джоб нет,
 * следующий тик или ночь поставят заново.
 */
@Processor(QueueNames.KPI_TASK_STORE)
export class KpiTaskStoreQueueProcessor {
    private readonly logger = new Logger(KpiTaskStoreQueueProcessor.name);

    constructor(private readonly runner: KpiTaskStoreJobRunner) {}

    @Process({ name: KPI_TASK_STORE_JOB_NAME, concurrency: 1 })
    @KpiCallSource(KPI_WORK.taskStore)
    async handle(job: Job<KpiTaskStoreJob>): Promise<void> {
        try {
            await this.runner.run(job.data);
        } catch (error) {
            this.logger.warn(
                `${KPI_TASK_STORE_LOG_TAG} ${job.data.domain} ${job.data.kind} (${job.data.trigger}): джоба не выполнена — ${(error as Error).message}`,
            );
        }
    }
}
