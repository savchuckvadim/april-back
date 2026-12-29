import { Module } from '@nestjs/common';
import { PBXModule } from '@lib/pbx';
import { QueueModule } from '@lib/queue/queue.module';
import { RedisModule } from '@lib/core/redis/redis.module';
import { GarantModule } from '@lib/garant';
import { InnerDealModule } from '../inner-deal/inner-deal.module';
import { DealSendController } from './controllers/deal-send.controller';
import { DealCreateBackgroundUseCase } from './use-cases/deal-create-background.use-case';
import { DealSendUseCase } from './use-cases/deal-send.use-case';
import { DealSendStatusUseCase } from './use-cases/deal-send-status.use-case';
import { DealSendPreflightUseCase } from './use-cases/deal-send-preflight.use-case';
import { DealSendProcessor } from './processor/deal-send.processor';
import { DealCreateCompanyService } from './services/deal-create-company.service';
import { DealCreateJobService } from './services/deal-create-job.service';
import { DealCreateTraceService } from './services/deal-create-trace.service';
import { DealCreateService } from './services/deal-create.service';
import { DealSendLatestService } from './services/deal-send-latest.service';
import { DealSendPlanService } from './services/deal-send-plan.service';
import { DealSendSupplyTextsService } from './services/deal-send-supply-texts.service';
import { OpenCompanyDealService } from './services/open-company-deal.service';

/**
 * Отправка сделки из конструктора в Bitrix — замена легаси
 * `garant-app.ru/api/konstructor/bitrix/deal/update`.
 */
@Module({
    // GarantModule — SupplyTextService: тексты поставки по коду (решение 2);
    // RedisModule — след попытки создания (requestKey) и последнее сохранение;
    // InnerDealModule — сборка конструктора под сделкой, созданной фоном
    imports: [
        PBXModule,
        QueueModule,
        GarantModule,
        RedisModule,
        InnerDealModule,
    ],
    controllers: [DealSendController],
    providers: [
        DealSendUseCase,
        DealCreateBackgroundUseCase,
        DealSendStatusUseCase,
        DealSendPreflightUseCase,
        DealSendProcessor,
        DealSendPlanService,
        DealSendLatestService,
        DealSendSupplyTextsService,
        DealCreateService,
        DealCreateCompanyService,
        DealCreateTraceService,
        DealCreateJobService,
        OpenCompanyDealService,
    ],
    exports: [DealSendUseCase],
})
export class DealSendModule {}
