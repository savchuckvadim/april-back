import { Module } from '@nestjs/common';
import { RedisModule } from '@/core/redis/redis.module';
import { PBXModule } from '@/modules/pbx';
import { PbxSmartItemFieldsModule } from '@lib/portal-lib/pbx/smart-item-fields';
import { QueueModule } from '@lib/queue';
import { DealActController } from './controllers/deal-act.controller';
import { SmartActProcessor } from './queue/smart-act.processor';
import { SmartActQueueService } from './services';
import { OrkDealsService } from './services/ork-deals.service';
import { DealPerodDataService } from './services/ork-deals/deal-perod-data.service';
import { ActSmartResolver } from './services/smart/act-smart.resolver';
import { CategorySmartActService } from './services/smart/category-smart-act.service';
import { SmartActItemsService } from './services/smart/smart-act-items.service';
import { ActNProductHandlerUseCase } from './usecases/act-n-product-handler.use-case';
import { OrkActsReconcilePlanUseCase } from './usecases/ork-acts-reconcile-plan.use-case';
import { OrkActsUpdateUseCase } from './usecases/ork-acts-update.use-case';

@Module({
    imports: [PBXModule, RedisModule, QueueModule, PbxSmartItemFieldsModule],
    controllers: [DealActController],
    providers: [
        ActSmartResolver,
        SmartActItemsService,
        OrkDealsService,
        DealPerodDataService,
        CategorySmartActService,
        OrkActsUpdateUseCase,
        OrkActsReconcilePlanUseCase,
        ActNProductHandlerUseCase,
        SmartActProcessor,
        SmartActQueueService,
    ],
    exports: [SmartActQueueService],
})
export class SmartActModule {}
