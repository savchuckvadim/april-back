import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CronOncePerCluster } from '@lib/core/schedule';
import {
    DAY_STORE_TOP_UP_CRON,
    DAY_STORE_TOP_UP_CRON_NAME,
} from '../constants/day-store-gate.const';
import { DAY_STORE_LOG_TAG } from '../constants/day-store.const';
import { DayStoreScheduledTopUpService } from '../services/day-store-scheduled-top-up.service';
import { KPI_WORK } from '../../shared/constants/kpi-work.const';
import { KpiCallSource } from '../../shared/lib/kpi-call-source.decorator';

/**
 * Тик дочитки по расписанию — раз в минуту; кто из порталов и когда
 * дочитывается — в `DayStoreScheduledTopUpService`. По кластеру тик идёт
 * один раз (`CronOncePerCluster`), а в процессе тики не накладываются:
 * пока прошлый не закончил (дочитка идёт минуты), новый пропускается.
 */
@Injectable()
export class DayStoreTopUpScheduler {
    private readonly logger = new Logger(DayStoreTopUpScheduler.name);
    private running = false;

    constructor(private readonly service: DayStoreScheduledTopUpService) {}

    @CronOncePerCluster(DAY_STORE_TOP_UP_CRON_NAME)
    @Cron(DAY_STORE_TOP_UP_CRON, { name: DAY_STORE_TOP_UP_CRON_NAME })
    @KpiCallSource(KPI_WORK.dayStoreTopUp)
    async tick(): Promise<void> {
        if (this.running) return;
        this.running = true;
        try {
            await this.service.runDue();
        } catch (error) {
            this.logger.warn(
                `${DAY_STORE_LOG_TAG} тик дочитки по расписанию: ${(error as Error).message}`,
            );
        } finally {
            this.running = false;
        }
    }
}
