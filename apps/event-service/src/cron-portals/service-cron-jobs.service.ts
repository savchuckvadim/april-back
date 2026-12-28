import { Injectable, Logger } from '@nestjs/common';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import { ServiceCronSwitch } from './service-cron-portals';
import { ServiceCronPortalsService } from './service-cron-portals.service';

/** Что расписание ставит в очередь каждому своему порталу. */
export interface ServiceCronJob {
    /** Настройка, которая включает расписание на портале. */
    enabledBy: ServiceCronSwitch;
    /** Название для сообщений о сбоях. */
    title: string;
    queue: QueueNames;
    job: JobNames;
    /** Данные задания кроме портала. */
    data?: Readonly<Record<string, unknown>>;
}

/**
 * Ставит задания расписания: по одному на портал, где оно включено. Вся
 * работа — в воркерах очередей. Сбой одного портала не задерживает остальные.
 */
@Injectable()
export class ServiceCronJobsService {
    private readonly logger = new Logger(ServiceCronJobsService.name);

    constructor(
        private readonly portals: ServiceCronPortalsService,
        private readonly dispatcher: QueueDispatcherService,
    ) {}

    async enqueue({
        enabledBy,
        title,
        queue,
        job,
        data,
    }: ServiceCronJob): Promise<void> {
        for (const domain of await this.portalsOf(enabledBy, title)) {
            try {
                await this.dispatcher.dispatch(
                    queue,
                    job,
                    { ...data, domain },
                    // Номер постоянный: пока задание портала не закончено,
                    // второе не встанет. Поэтому законченные убираем сразу.
                    `${domain}:${job}`,
                    { attempts: 1, removeOnComplete: true, removeOnFail: true },
                );
            } catch (error) {
                this.logger.error(
                    `${title} ${domain}: задание не поставлено — ${(error as Error).message}`,
                    { telegram: true, domain },
                );
            }
        }
    }

    /** Настройки не прочитаны — запуск пропущен, и об этом нужно знать. */
    private async portalsOf(
        enabledBy: ServiceCronSwitch,
        title: string,
    ): Promise<string[]> {
        try {
            return await this.portals.list(enabledBy);
        } catch (error) {
            this.logger.error(
                `${title}: запуск пропущен, настройки порталов не прочитаны — ${(error as Error).message}`,
                { telegram: true },
            );
            return [];
        }
    }
}
