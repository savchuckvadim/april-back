import { Module } from '@nestjs/common';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { QueueModule } from '@lib/queue';
import { ServiceCronJobsService } from './service-cron-jobs.service';
import { ServiceCronPortalsService } from './service-cron-portals.service';

/** Расписания отдела сервиса по порталам — включаются в админке. */
@Module({
    imports: [PortalAppSettingsModule, QueueModule],
    providers: [ServiceCronPortalsService, ServiceCronJobsService],
    exports: [ServiceCronJobsService],
})
export class ServiceCronPortalsModule {}
