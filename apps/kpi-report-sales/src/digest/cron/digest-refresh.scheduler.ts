import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CronOncePerCluster } from '@lib/core/schedule';
import {
    KPI_DIGEST_REFRESH_CALL_OPERATION,
    KPI_DIGEST_REFRESH_CALL_SOURCE,
    KPI_DIGEST_REFRESH_CRON,
    KPI_DIGEST_REFRESH_CRON_NAME,
} from '../constants/digest-refresh.const';
import { KPI_DIGEST_LOG_TAG } from '../constants/digest.const';
import { DigestRefreshService } from '../services/digest-refresh.service';
import { KpiCallSource } from '../../shared/lib/kpi-call-source.decorator';

/**
 * Тик фонового обновления готовой копии дайджеста — раз в минуту; кто из
 * порталов и когда обновляется — в `DigestRefreshService`. По кластеру тик
 * идёт один раз (`CronOncePerCluster`), а в процессе тики не накладываются:
 * пока прошлый не закончил (обновление идёт минуты), новый пропускается.
 */
@Injectable()
export class DigestRefreshScheduler {
    private readonly logger = new Logger(DigestRefreshScheduler.name);
    private running = false;

    constructor(private readonly service: DigestRefreshService) {}

    @CronOncePerCluster(KPI_DIGEST_REFRESH_CRON_NAME)
    @Cron(KPI_DIGEST_REFRESH_CRON, { name: KPI_DIGEST_REFRESH_CRON_NAME })
    // Те же источник и описание, что у прохода внутри (DigestRefreshService):
    // вложенный runAsCallSource берёт описание у внешнего контекста.
    @KpiCallSource({
        source: KPI_DIGEST_REFRESH_CALL_SOURCE,
        operation: KPI_DIGEST_REFRESH_CALL_OPERATION,
    })
    async tick(): Promise<void> {
        if (this.running) return;
        this.running = true;
        try {
            await this.service.runDue();
        } catch (error) {
            this.logger.warn(
                `${KPI_DIGEST_LOG_TAG} тик обновления готовой копии: ${(error as Error).message}`,
            );
        } finally {
            this.running = false;
        }
    }
}
