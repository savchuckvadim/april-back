import { Module } from '@nestjs/common';
import { InitDealController } from './init-deal.controller';
import { InitDealUseCase } from './init-deal.use-case';
import { PBXModule } from '@lib/pbx';
import { CopyInnerDealService } from './services/copy-inner-deal.service';
import { OnlineModule } from '@lib/online/client/online/api-online.module';
import { TelegramModule } from '@lib/telegram/telegram.module';
import { QueueModule } from '@lib/queue/queue.module';
import { InitDealProcessor } from './processor/init-deal.processor';
import { OrkHistoryBxListModule } from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import { InnerDealModule } from '../../modules/inner-deal/inner-deal.module';
import { AppCacheServiceModule } from '@lib/app-cache';
import { RedisModule } from '@lib/core/redis/redis.module';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { InitDealProgressStore } from './services/init-deal-progress.store';
import { InitDealRescueService } from './rescue/init-deal-rescue.service';
import { InitDealRescueScheduler } from './rescue/init-deal-rescue.scheduler';

/**
 * Сервисная сделка по закрытой заявке RPA «Поставка»: вебхук робота,
 * воркер очереди service-deals и подстраховка (крон). Устройство и
 * решения — README.md рядом.
 *
 * AppCacheServiceModule — журнал шагов и метки попыток; RedisModule — лок
 * крона; PortalAppSettingsModule — порталы и параметры подстраховки
 * (настройки приложения konstructor). Крону нужен ScheduleModule.forRoot()
 * в корне приложения.
 */
@Module({
    imports: [
        PBXModule,
        OnlineModule,
        TelegramModule,
        QueueModule,
        OrkHistoryBxListModule,
        InnerDealModule,
        AppCacheServiceModule,
        RedisModule,
        PortalAppSettingsModule,
    ],
    controllers: [InitDealController],
    providers: [
        InitDealUseCase,
        CopyInnerDealService,
        InitDealProcessor,
        InitDealProgressStore,
        InitDealRescueService,
        InitDealRescueScheduler,
    ],
    exports: [],
})
export class SupplyInitDealModule {}
