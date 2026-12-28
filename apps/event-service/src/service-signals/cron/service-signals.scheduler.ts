import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CronOncePerCluster } from '@lib/core/schedule';
import { JobNames, QueueNames } from '@lib/queue';
import { ServiceCronJobsService } from '../../cron-portals/service-cron-jobs.service';
import { SERVICE_SIGNALS_CRON_NAME } from '../consts/service-signals.const';

/**
 * Каждые 10 минут ставит задание порталам, где в админке включена «Фоновая
 * обработка Сервисных сигналов».
 */
@Injectable()
export class ServiceSignalsScheduler {
    constructor(private readonly jobs: ServiceCronJobsService) {}

    @CronOncePerCluster(SERVICE_SIGNALS_CRON_NAME)
    @Cron(CronExpression.EVERY_10_MINUTES, {
        name: SERVICE_SIGNALS_CRON_NAME,
        timeZone: 'Europe/Moscow',
    })
    async tick(): Promise<void> {
        await this.jobs.enqueue({
            enabledBy: 'signalsEnabled',
            title: 'Сервисные сигналы',
            queue: QueueNames.SERVICE_SIGNALS,
            job: JobNames.SERVICE_SIGNALS_RUN,
        });
    }
}
