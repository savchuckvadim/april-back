import { Injectable } from '@nestjs/common';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import {
    resolveServiceCronPortals,
    ServiceCronSwitch,
} from './service-cron-portals';

/**
 * На каких порталах работает расписание отдела сервиса. Читает настройки
 * из базы мимо кэша: включение и выключение в админке действует со
 * следующего запуска.
 */
@Injectable()
export class ServiceCronPortalsService {
    constructor(private readonly appSettings: PortalAppSettingsService) {}

    async list(key: ServiceCronSwitch): Promise<string[]> {
        const rows = await this.appSettings.listByAppCode(
            EnumPortalAppCode.eventService,
        );
        return resolveServiceCronPortals(rows, key);
    }
}
