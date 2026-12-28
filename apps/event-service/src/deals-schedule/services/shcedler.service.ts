import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CronOncePerCluster } from '@lib/core/schedule';
import { JobNames, QueueNames } from '@lib/queue';
import { ServiceCronJobsService } from '../../cron-portals/service-cron-jobs.service';
import { CronJobName } from '../deals-schedule.const';

const MOSCOW_TZ = 'Europe/Moscow';

/**
 * Расписания по сервисным сделкам. На каких порталах работает каждое, решают
 * настройки «Отдел сервиса» в админке; что делает — описано в `cron-roster`.
 */
@Injectable()
export class SchedulerService {
    constructor(private readonly jobs: ServiceCronJobsService) {}

    @CronOncePerCluster(CronJobName.MOVE_DEALS)
    @Cron(CronExpression.EVERY_5_HOURS, {
        name: CronJobName.MOVE_DEALS,
        timeZone: MOSCOW_TZ,
    })
    async moveDeals(): Promise<void> {
        await this.jobs.enqueue({
            enabledBy: 'dealStagesEnabled',
            title: 'Перенос сделок по стадиям',
            queue: QueueNames.SERVICE_DEALS_SCHEDULE,
            job: JobNames.SERVICE_DEAL_MOVE_STAGES,
        });
    }

    /** Пятница, 15:00. */
    @CronOncePerCluster(CronJobName.CHECK_DEALS_EVERY_WEEK)
    @Cron('0 0 15 * * 5', {
        name: CronJobName.CHECK_DEALS_EVERY_WEEK,
        timeZone: MOSCOW_TZ,
    })
    async checkDealsEveryWeek(): Promise<void> {
        await this.jobs.enqueue({
            enabledBy: 'dealCheckEnabled',
            title: 'Проверка сервисных сделок',
            queue: QueueNames.SERVICE_DEALS_ORDER,
            job: JobNames.SERVICE_DEALS_ORDER,
        });
    }

    /** Четверг, 20:25. */
    @CronOncePerCluster(CronJobName.ACTUALIZE_FIN_SERVICES_WITH_TASKS)
    @Cron('0 25 20 * * 4', {
        name: CronJobName.ACTUALIZE_FIN_SERVICES_WITH_TASKS,
        timeZone: MOSCOW_TZ,
    })
    async actualizeDealsFinServicesWithTasks(): Promise<void> {
        await this.jobs.enqueue({
            enabledBy: 'actsRefreshEnabled',
            title: 'Пересчёт актов',
            queue: QueueNames.SERVICE_GENERATE_ACTS,
            job: JobNames.SERVICE_GENERATE_ACTS,
            data: { withTasks: true },
        });
    }
}
