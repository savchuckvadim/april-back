import { Module } from '@nestjs/common';
import { PBXModule } from '@lib/pbx';
import { PortalWorkingHoursService } from './portal-working-hours.service';

/**
 * График портала (`calendar.settings.get`) для новых потребителей: сервис с
 * кэшем на час и дефолтом пн–пт 9–18. Модули event-sales по-прежнему
 * объявляют `PortalWorkingHoursService` в своих providers (у каждого свой
 * экземпляр и свой кэш — как до выноса в библиотеку); модуль — для тех,
 * кому хватает одного экземпляра на модуль (дайджест kpi-sales).
 */
@Module({
    imports: [PBXModule],
    providers: [PortalWorkingHoursService],
    exports: [PortalWorkingHoursService],
})
export class PortalWorkingHoursModule {}
