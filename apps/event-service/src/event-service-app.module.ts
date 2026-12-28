import { Module } from '@nestjs/common';
import { DealsScheduleModule } from './deals-schedule/deals-schedule.module';
import { SkapModule } from './skap/skap.module';
import { CallEventModule } from './call-event/call-event.module';
import { SsRestoreModule } from './ss-restore/ss-restore.module';
import { OrkSupplyTaskModule } from './ork-supply-task/ork-supply-task.module';
import { ServiceSignalsModule } from './service-signals/service-signals.module';

@Module({
    imports: [
        DealsScheduleModule,
        SkapModule,
        CallEventModule,
        SsRestoreModule,
        OrkSupplyTaskModule,
        ServiceSignalsModule,
    ],
    exports: [
        DealsScheduleModule,
        SkapModule,
        CallEventModule,
        SsRestoreModule,
        OrkSupplyTaskModule,
        ServiceSignalsModule,
    ],
})
export class EventServiceAppModule {}
