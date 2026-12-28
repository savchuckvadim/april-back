import { Module } from '@nestjs/common';
import { CRON_JOBS_ROSTER_SOURCE } from '@lib/core/schedule';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { EventServiceCronRosterService } from './event-service-cron-roster.service';

/**
 * Сведения о кронах отдела сервиса для стартового отчёта
 * (`CronJobsReportModule.forRoot({ imports: [EventServiceCronRosterModule] })`).
 */
@Module({
    imports: [PortalAppSettingsModule],
    providers: [
        EventServiceCronRosterService,
        {
            provide: CRON_JOBS_ROSTER_SOURCE,
            useExisting: EventServiceCronRosterService,
        },
    ],
    exports: [CRON_JOBS_ROSTER_SOURCE],
})
export class EventServiceCronRosterModule {}
