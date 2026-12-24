import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CronOncePerCluster } from '@lib/core/schedule';
import { KPI_TASK_STORE_LOG_TAG } from '@lib/kpi-task-store';
import {
    KPI_TASK_STORE_CRON,
    KPI_TASK_STORE_CRON_NAME,
} from '../constants/task-store.const';
import { KpiTaskStoreScheduleService } from '../services/task-store-schedule.service';
import { KPI_WORK } from '../../shared/constants/kpi-work.const';
import { KpiCallSource } from '../../shared/lib/kpi-call-source.decorator';

/**
 * Тик хранилища задач — раз в минуту; кому и какой проход — решает
 * `KpiTaskStoreScheduleService`. По кластеру тик идёт один раз
 * (`CronOncePerCluster`), в процессе тики не накладываются: пока прошлый
 * не закончил, новый пропускается.
 */
@Injectable()
export class KpiTaskStoreScheduler {
    private readonly logger = new Logger(KpiTaskStoreScheduler.name);
    private running = false;

    constructor(private readonly service: KpiTaskStoreScheduleService) {}

    @CronOncePerCluster(KPI_TASK_STORE_CRON_NAME)
    @Cron(KPI_TASK_STORE_CRON, { name: KPI_TASK_STORE_CRON_NAME })
    @KpiCallSource(KPI_WORK.taskStoreTick)
    async tick(): Promise<void> {
        if (this.running) return;
        this.running = true;
        try {
            await this.service.runDue();
        } catch (error) {
            this.logger.warn(
                `${KPI_TASK_STORE_LOG_TAG} тик расписания: ${(error as Error).message}`,
            );
        } finally {
            this.running = false;
        }
    }
}
