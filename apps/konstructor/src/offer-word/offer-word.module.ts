import { InvoiceNumberGuardModule } from '@app/konstructor/modules/invoice-number-guard';
import { WordTemplateModule } from '@app/konstructor/modules/offer-template/word';
import { OfferWordGenerateController } from './controllers/offer-word-generate.controller';
import { OfferWordPdfPreviewController } from './controllers/offer-word-pdf-preview.controller';
import { OfferWordCoreGenerateService } from './services/offer-word-core/offer-word-core-generate.service';
import { OfferWordByTemplateGenerateUseCase } from './use-cases/offer-word-by-template-generate.use-case';
import { OfferWordEphemeralPdfDocumentService } from './services/preview-generate/offer-word-ephemeral-pdf-document.service';
import { OfferWordPdfExportService } from './services/pdf-export/offer-word-pdf-export.service';
import { PdfMergeService } from './services/pdf-export/pdf-merge.service';
import { Module } from '@nestjs/common';
import { QueueModule } from '@lib/queue/queue.module';
import { RedisModule } from '@lib/core/redis/redis.module';
import { GarantModule } from '@lib/garant';
import { PortalKonstructorModule } from '@lib/portal-lib/konstructor/portal-konstructor.module';
import { ProviderModule } from '@lib/portal-lib/konstructor/provider';
import { StorageModule } from '@lib/core/storage/storage.module';
import { FileLinkModule } from '@lib/core/file-link/file-link.module';
import { OfferRenderInfoblocksService } from './services/render-data-services/offer-render-infoblocks.service';
import { InfoblocksRenderDataService } from '../document-generate/infoblocks/infoblock-render-data.service';
import { DocumentGenerateModule } from '../document-generate/document-generate.module';
import { OfferRenderPriceService } from './services/render-data-services/offer-render-price.service';
import { LibreOfficeModule } from '@app/konstructor/modules/libre-office';
import { OfferRenderDataService } from './services/render-data-services/offer-render-data.service';
import { InnerDealModule } from '@app/konstructor/modules/inner-deal/inner-deal.module';
import { OfferRenderProviderRqService } from './services/render-data-services/offer-render-provider-rq.service';
import { OfferRenderRecipientService } from './services/render-data-services/offer-render-recipient.service';
import { OfferRenderManagerService } from './services/render-data-services/offer-render-manager.service';
import { OfferWordEphemeralPdfQueueService } from './services/queue/offer-word-ephemeral-pdf-queue.service';
import { OfferWordCancelWatcher } from './services/queue/offer-word-cancel-watcher.service';
import { OfferGenerateQueueService } from './services/queue/offer-generate-queue.service';
import { InvoiceWordCoreGenerateService } from './services/invoice-word-core/invoice-word-core-generate.service';
import { InvoiceDocumentsBuildService } from './services/invoice-word-core/invoice-documents-build.service';
import { InvoiceRenderDataService } from './services/render-data-services/invoice-render-data.service';
import { InvoiceTemplateModule } from '@app/konstructor/modules/invoice-template';
import { DocumentTemplateModule } from '@lib/portal-lib/konstructor/document-template';
import { InvoiceTemplateSourceService } from './services/invoice-word-core/invoice-template-source.service';
import { OfferBxTimelineService } from './services/bitrix/offer-bx-timeline.service';
import { PBXModule } from '@lib/pbx';
import { BitrixDocumentSaveFlowService } from './services/bitrix/bitrix-document-save-flow.service';
import { DocumentBuildService } from './services/document-build.service';
import { OfferTemplateModule } from '@app/konstructor/modules/offer-template/offer-template.module';
import { OfferRenderGeneralProductService } from './services/render-data-services/offer-render-general-product.service';
import { OfferWordMultiGenerateController } from './multi/controllers/offer-word-multi-generate.controller';
import { OfferWordMultiBuildService } from './multi/services/offer-word-multi-build.service';
import { OfferWordMultiSupplyEnrichService } from './multi/services/offer-word-multi-supply-enrich.service';
import { OfferWordMultiGenerateUseCase } from './multi/use-cases/offer-word-multi-generate.use-case';
import { OfferGenerateMultiQueueService } from './multi/services/queue/offer-generate-multi-queue.service';
import { InvoiceIssueModule } from '../modules/invoice-issue';

/**
 * Генерация КП: ручки, сервисы и постановка заданий в очередь.
 *
 * Процессоров очередей здесь НЕТ — они в OfferWordWorkerModule, который
 * подключает только приложение konstructor. Этот модуль импортирует ещё и
 * admin, а любой @Processor отсюда сделал бы его вторым потребителем очередей
 * КП (см. offer-word-worker.module.ts).
 */
@Module({
    imports: [
        QueueModule,
        RedisModule,
        WordTemplateModule,
        OfferTemplateModule,
        GarantModule,
        PortalKonstructorModule,
        ProviderModule,
        StorageModule,
        FileLinkModule,
        DocumentGenerateModule,
        LibreOfficeModule,
        InnerDealModule,
        InvoiceTemplateModule,
        // подбор шаблона счёта по порталу, поставщику, клиенту и поставке
        DocumentTemplateModule,
        PBXModule,
        // событие журнала «счета выданы» и поток продаж event-sales (КП v2)
        InvoiceIssueModule,
        // номер счёта, занятый другим составом, меняется до сборки
        InvoiceNumberGuardModule,
    ],
    controllers: [
        OfferWordGenerateController,
        OfferWordPdfPreviewController,
        OfferWordMultiGenerateController,
    ],
    providers: [
        OfferWordCoreGenerateService,
        OfferWordByTemplateGenerateUseCase,
        OfferWordEphemeralPdfDocumentService,
        OfferWordPdfExportService,
        PdfMergeService,
        OfferRenderInfoblocksService,
        InfoblocksRenderDataService,
        OfferRenderPriceService,
        OfferRenderGeneralProductService,
        OfferRenderDataService,
        OfferRenderProviderRqService,
        OfferRenderRecipientService,
        OfferRenderManagerService,
        OfferWordEphemeralPdfQueueService,
        OfferWordCancelWatcher,
        OfferGenerateQueueService,
        InvoiceWordCoreGenerateService,
        InvoiceDocumentsBuildService,
        InvoiceTemplateSourceService,
        InvoiceRenderDataService,
        OfferBxTimelineService,
        BitrixDocumentSaveFlowService,
        DocumentBuildService,
        // КП v2 — мультивариантность: отдельный путь рядом со старым
        OfferWordMultiBuildService,
        OfferWordMultiSupplyEnrichService,
        OfferWordMultiGenerateUseCase,
        OfferGenerateMultiQueueService,
    ],
    exports: [
        // Данные КП нужны и PDF-генерации (offer-pdf): один расчёт на оба формата
        OfferRenderDataService,
        BitrixDocumentSaveFlowService,
        OfferBxTimelineService,
        // Склейка PDF вариантов нужна и PDF-КП (offer-pdf)
        PdfMergeService,
        // Данные счёта (реквизиты, строки, итоги, номер) нужны и PDF-счёту
        // (offer-pdf): суммы считаются один раз на оба формата
        InvoiceRenderDataService,
        // Сборка счетов (Word-шаблон портала) нужна и ручке «только счёт»
        InvoiceDocumentsBuildService,
        // Зависимости процессоров из OfferWordWorkerModule
        OfferWordByTemplateGenerateUseCase,
        OfferWordMultiGenerateUseCase,
        OfferWordEphemeralPdfDocumentService,
        OfferWordCancelWatcher,
    ],
})
export class OfferWordModule {}
