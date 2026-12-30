import { BullModule } from '@nestjs/bull';
import { Module } from '@nestjs/common';
import { EventSilenceModule } from '@/core';
import { PBXModule } from '@/modules/pbx/pbx.module';
import { QueueModule } from '@/modules/queue/queue.module';
import { RedisModule } from '@lib/core/redis/redis.module';
import { PbxPresentationSmartModule } from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { PbxZprSmartModule } from '@lib/portal-lib/pbx/pbx-zpr-smart';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { PortalWorkingHoursModule } from '@lib/portal-working-hours';
import { UserNameResolver } from '../shared/lead-request/user-name.resolver';
import { XoLaunchRegistryModule } from '../shared/xo-dispatch/launch/xo-launch-registry.module';
import { TMC_COLD_QUEUE } from './cold-hook-tmc.const';
import { TmcColdHookController } from './controllers/tmc-cold-hook.controller';
import { TmcColdProcessor } from './queue/tmc-cold.processor';
import { TmcColdRescueScheduler } from './rescue/tmc-cold-rescue.scheduler';
import { TmcColdRescueService } from './rescue/tmc-cold-rescue.service';
import { TmcColdIntakeService } from './services/tmc-cold-intake.service';
import { TmcColdRunService } from './services/tmc-cold-run.service';

/**
 * Холодный обзвон ТМЦ — отдельный модуль (решение владельца 29.12.2026):
 * своя ручка `event-sales-hook/cold-call-tmc`, окно тишины, очередь, поля
 * карточки и подстраховка с настройками в админке.
 *
 * Из `cold-hook-v2` берутся готовые классы чтения и записи клиента, сам
 * модуль ХО не импортируется. Общая с ним только касса портала.
 */
@Module({
    imports: [
        EventSilenceModule,
        QueueModule,
        BullModule.registerQueue({ name: TMC_COLD_QUEUE }),
        PBXModule,
        PbxPresentationSmartModule,
        PbxZprSmartModule,
        PortalAppSettingsModule,
        PortalWorkingHoursModule,
        XoLaunchRegistryModule,
        // Не глобальный: без импорта приложение не поднимется.
        RedisModule,
    ],
    controllers: [TmcColdHookController],
    providers: [
        TmcColdIntakeService,
        TmcColdRunService,
        TmcColdProcessor,
        TmcColdRescueService,
        TmcColdRescueScheduler,
        UserNameResolver,
    ],
})
export class ColdHookTmcModule {}
