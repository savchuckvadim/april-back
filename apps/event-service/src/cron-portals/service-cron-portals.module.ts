import { Module } from '@nestjs/common';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { ServiceCronPortalsService } from './service-cron-portals.service';

/** Порталы для расписаний отдела сервиса — по настройкам админки. */
@Module({
    imports: [PortalAppSettingsModule],
    providers: [ServiceCronPortalsService],
    exports: [ServiceCronPortalsService],
})
export class ServiceCronPortalsModule {}
