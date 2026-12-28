import { Module } from '@nestjs/common';
import { PortalSessionModule } from '@lib/auth';
import { RedisModule } from '@lib/core/redis/redis.module';
import { PBXModule } from '@lib/pbx';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { InnerDealModule } from '../../modules/inner-deal/inner-deal.module';
import { SalesDocumentFlowModule } from '../../modules/sales-document-flow/sales-document-flow.module';
import { InitSupplyModule } from '../init-supply/init-supply.module';
import { DirectServiceDealController } from './controllers/direct-service-deal.controller';
import { HandoverCommentsService } from './services/handover-comments.service';
import { HandoverOperationService } from './services/handover-operation.service';
import { ServiceDealCompositionService } from './services/service-deal-composition.service';
import { ServiceDealFilesService } from './services/service-deal-files.service';
import { ServiceDealFinderService } from './services/service-deal-finder.service';
import { ServiceDealTransferService } from './services/service-deal-transfer.service';
import { ServiceDealWriterService } from './services/service-deal-writer.service';
import { DirectServiceDealUseCase } from './use-cases/direct-service-deal.use-case';

/**
 * Облегчённая передача в отдел сервиса: сервисная сделка из конструктора без
 * заявки RPA.
 *
 * InitSupplyModule даёт контакты, файлы, папку Диска и страницы состава
 * заявки, InnerDealModule слепки и варианты, SalesDocumentFlowModule событие
 * потока продаж, PortalAppSettingsModule настройку
 * `supply_light_handover_enabled`, PortalSessionModule guard сессии портала,
 * RedisModule замок и ответ по `operationId`.
 */
@Module({
    imports: [
        PBXModule,
        PortalSessionModule,
        PortalAppSettingsModule,
        RedisModule,
        InnerDealModule,
        InitSupplyModule,
        SalesDocumentFlowModule,
    ],
    controllers: [DirectServiceDealController],
    providers: [
        DirectServiceDealUseCase,
        HandoverOperationService,
        ServiceDealFinderService,
        ServiceDealWriterService,
        ServiceDealTransferService,
        ServiceDealCompositionService,
        ServiceDealFilesService,
        HandoverCommentsService,
    ],
})
export class DirectServiceDealModule {}
