import { Module } from '@nestjs/common';
import { PBXModule } from '@/modules/pbx';
import { RedisModule } from '@/core/redis/redis.module';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { QueueModule } from '@lib/queue';
import { ServiceCronPortalsModule } from '../cron-portals/service-cron-portals.module';
import { ServiceSignalsScheduler } from './cron/service-signals.scheduler';
import { ServiceSignalsProcessor } from './queue/service-signals.processor';
import { SignalReportStore } from './services/signal-report.store';
import { ProcessServiceSignalsUseCase } from './use-cases/process-service-signals.use-case';

/**
 * Сервисные сигналы по крону — вместо отправщика из Битрикса
 * (`/event/task/event-task` старого бэка). Включается настройкой портала.
 */
@Module({
    imports: [
        PBXModule,
        RedisModule,
        QueueModule,
        PortalAppSettingsModule,
        ServiceCronPortalsModule,
    ],
    providers: [
        ServiceSignalsScheduler,
        ServiceSignalsProcessor,
        ProcessServiceSignalsUseCase,
        SignalReportStore,
    ],
})
export class ServiceSignalsModule {}
