import { Module } from '@nestjs/common';
import { ServiceCronPortalsModule } from '../cron-portals/service-cron-portals.module';
import { DealsMoveModule } from '../deals-move/deals-move.module';
import { DealsOrderModule } from '../deals-order/deals-order.module';
import { SmartActModule } from '../smart-act';
import { SchedulerService } from './services/shcedler.service';

/** Расписания по сервисным сделкам и воркеры, которые их выполняют. */
@Module({
    imports: [
        ServiceCronPortalsModule,
        DealsMoveModule,
        DealsOrderModule,
        SmartActModule,
    ],
    providers: [SchedulerService],
})
export class DealsScheduleModule {}
