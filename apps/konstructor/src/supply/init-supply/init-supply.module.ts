import { Module } from '@nestjs/common';
import { InitSupplyBxrqService } from './services/bxrq/init-supply-bxrq.service';
import { InitSupplyController } from './init-supply.controller';
import { PBXModule } from '@lib/pbx';
import { InitSupplyUseCase } from './init-supply.use-case';
import { InitSupplyRpaFieldsService } from './services/rpa-fields/init-supply-rpa-fields.service';
import { InitSupplyRpaSupplyReportFileFieldService } from './services/rpa-fields/supply-report-file-field.service';
import { InitSupplyRpaRqFieldsService } from './services/rpa-fields/rq-fields.service';
import { InitSupplyRpaCrmFieldsService } from './services/rpa-fields/crm-fields.service';
import { InitSupplyRpaSupplyReportFieldsService } from './services/rpa-fields/supply-report-fields.service';
import { InitSupplyRpaPbxItemsFieldsService } from './services/rpa-fields/pbx-items-fields.service';
import { InitSupplyContactsService } from './services/contacts/init-supply-contacts.service';
import { InitSupplyFileService } from './services/file/init-supply-file.service';
import { InitSupplyDealFileFieldsService } from './services/file/init-supply-deal-file-fields.service';
import { InitSupplyTimelineCommentService } from './services/rpa-timeline-comment/init-supply-timeline-comment.service';
import { ProviderCommentService } from './services/rpa-timeline-comment/provider-comment.service';
import { ProviderModule } from '@lib/portal-lib/konstructor/provider';
import { ArmCommentService } from './services/rpa-timeline-comment/arm-comment.service';
import { RqCommentService } from './services/rpa-timeline-comment/rq-comment.service';
import { InfoblockConsaltingService } from './services/rpa-timeline-comment/infoblock/infoblock-consalting.service';
import { ComplectCommentService } from './services/rpa-timeline-comment/complect-comment.service';
import { GoodsCommentService } from './services/rpa-timeline-comment/goods-comment.service';
import { RpaTimelineSyncService } from './services/rpa-timeline-comment/rpa-timeline-sync.service';
import { SupplyTimelinesService } from './services/rpa-timeline-comment/supply-timelines.service';
import { InfoblockGeneralService } from './services/rpa-timeline-comment/infoblock/infoblock-general.service';
import { InfoblockOtherService } from './services/rpa-timeline-comment/infoblock/infoblock-other.service';
import { InfoblockLtService } from './services/rpa-timeline-comment/infoblock/infoblock-lt.service';
import { InfoblocksCommentService } from './services/rpa-timeline-comment/infoblocks-comment.service';
import { ContractCommentService } from './services/rpa-timeline-comment/contract-comment.service';
import { TotalSumCommentService } from './services/rpa-timeline-comment/total-comment.service';
import { TelegramModule } from '@lib/telegram/telegram.module';
import { OfferWordModule } from '../../offer-word/offer-word.module';
import { DocumentGenerateModule } from '../../document-generate/document-generate.module';
import { InitSupplyDiskService } from './services/disk/init-supply-disk.service';
import { InnerDealModule } from '../../modules/inner-deal/inner-deal.module';
import { SalesDocumentFlowModule } from '../../modules/sales-document-flow/sales-document-flow.module';

/**
 * Диск Битрикса берётся у OfferWordModule: он уже экспортирует
 * BitrixDocumentSaveFlowService (папка сделки, загрузка файлов), которым
 * пользуются КП и договор. Своей копии провайдера здесь нет.
 *
 * Варианты сделки (слепки с элементами смарта) читает InnerDealService из
 * InnerDealModule: по ним заявка закрывает варианты, не вошедшие в поставку.
 *
 * DocumentGenerateModule раскрывает пакеты ЭР по каталогу для страниц таймлайна.
 *
 * SalesDocumentFlowModule ставит событие «поставка» в поток продаж event-sales.
 */
@Module({
    imports: [
        PBXModule,
        ProviderModule,
        TelegramModule,
        OfferWordModule,
        DocumentGenerateModule,
        InnerDealModule,
        SalesDocumentFlowModule,
    ],
    controllers: [InitSupplyController],
    providers: [
        InitSupplyUseCase,

        // RPA fields
        InitSupplyBxrqService,
        InitSupplyRpaFieldsService,
        InitSupplyRpaPbxItemsFieldsService,
        InitSupplyRpaSupplyReportFieldsService,
        InitSupplyRpaRqFieldsService,
        InitSupplyRpaCrmFieldsService,
        InitSupplyRpaSupplyReportFileFieldService,
        InitSupplyFileService,

        // контакты клиента: компания → сделка → rpa_crm_contacts
        InitSupplyContactsService,
        InitSupplyDealFileFieldsService,

        // документы заявки на Диске Битрикса
        InitSupplyDiskService,

        // RPA timeline comment
        InitSupplyTimelineCommentService,
        RpaTimelineSyncService,
        SupplyTimelinesService,
        ProviderCommentService,
        ArmCommentService,
        RqCommentService,
        ComplectCommentService,
        GoodsCommentService,
        InfoblocksCommentService,
        InfoblockConsaltingService,
        InfoblockGeneralService,
        InfoblockOtherService,
        InfoblockLtService,
        ContractCommentService,
        TotalSumCommentService,
    ],
    // облегчённая передача в сервис (direct-service-deal) собирает контакты,
    // файлы, папку Диска и страницы состава теми же сервисами
    exports: [
        InitSupplyContactsService,
        InitSupplyDealFileFieldsService,
        InitSupplyDiskService,
        InitSupplyFileService,
        InitSupplyTimelineCommentService,
    ],
})
export class InitSupplyModule {}
