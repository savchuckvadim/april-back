import { Injectable } from '@nestjs/common';
import { CronJobsRoster, CronJobsRosterSource } from '@lib/core/schedule';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { buildEventServiceCronRoster } from './event-service-cron-roster';

/**
 * Источник сведений о кронах для стартового отчёта. Ошибку чтения настроек
 * не прячет: отчёт допишет её строкой и покажет голый список кронов.
 */
@Injectable()
export class EventServiceCronRosterService implements CronJobsRosterSource {
    constructor(private readonly appSettings: PortalAppSettingsService) {}

    async resolve(): Promise<CronJobsRoster> {
        return buildEventServiceCronRoster(
            await this.appSettings.listByAppCode(
                EnumPortalAppCode.eventService,
            ),
        );
    }
}
