import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CronOncePerCluster } from '@lib/core/schedule';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import { ServiceCronPortalsService } from '../../cron-portals/service-cron-portals.service';
import { SERVICE_SIGNALS_CRON_NAME } from '../consts/service-signals.const';

/**
 * Каждые 10 минут ставит задание порталам, где в админке включена «Фоновая
 * обработка Сервисных сигналов». Вся работа — в воркере очереди.
 */
@Injectable()
export class ServiceSignalsScheduler {
    private readonly logger = new Logger(ServiceSignalsScheduler.name);

    constructor(
        private readonly portals: ServiceCronPortalsService,
        private readonly queueDispatcher: QueueDispatcherService,
    ) {}

    @CronOncePerCluster(SERVICE_SIGNALS_CRON_NAME)
    @Cron(CronExpression.EVERY_10_MINUTES, {
        name: SERVICE_SIGNALS_CRON_NAME,
        timeZone: 'Europe/Moscow',
    })
    async tick(): Promise<void> {
        for (const domain of await this.portals.list('signalsEnabled')) {
            try {
                await this.queueDispatcher.dispatch(
                    QueueNames.SERVICE_SIGNALS,
                    JobNames.SERVICE_SIGNALS_RUN,
                    { domain },
                    // Второе задание портала не встанет, пока есть первое.
                    `${domain}:run`,
                    { attempts: 1, removeOnComplete: true, removeOnFail: true },
                );
            } catch (error) {
                this.logger.error(
                    `Сервисные сигналы ${domain}: задание не поставлено — ${(error as Error).message}`,
                    { telegram: true, domain },
                );
            }
        }
    }
}
