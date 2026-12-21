import { Module } from '@nestjs/common';
import { PortalSessionModule } from '@lib/auth';
import { RedisModule } from '@lib/core/redis/redis.module';
import { PBXModule } from '@lib/pbx';
import { ProviderModule } from '@lib/portal-lib/konstructor/provider';
import { DocumentGenerateModule } from '../../document-generate/document-generate.module';
import { OfferPdfModule } from '../../offer-pdf/offer-pdf.module';
import { OfferWordModule } from '../../offer-word/offer-word.module';
import { ComplectVariantOfferStageService } from '../complect-variant-lifecycle/services/complect-variant-offer-stage.service';
import { InvoiceIssueModule } from '../invoice-issue';
import { InvoicePayLinkModule } from '../invoice-pay-link';
import { InvoiceNumberGuardModule } from '../invoice-number-guard';
import { InvoiceTemplateModule } from '../invoice-template';
import { KonstructorInvoiceModule } from '../konstructor-invoice';
import { InvoicePayLinkController } from './controllers/invoice-pay-link.controller';
import { KonstructorInvoiceApiController } from './controllers/konstructor-invoice-api.controller';
import { InvoiceDealSaveService } from './services/invoice-deal-save.service';
import { InvoiceGenerateBuildService } from './services/invoice-generate-build.service';
import { InvoiceOperationService } from './services/invoice-operation.service';
import { InvoicePayLinkUseCase } from './use-cases/invoice-pay-link.use-case';
import { KonstructorInvoiceApiUseCase } from './use-cases/invoice-api.use-case';
import { KonstructorInvoiceGenerateUseCase } from './use-cases/invoice-generate.use-case';

/**
 * Вкладка «Счета» конструктора: список счетов сделки и действия над ними
 * (`POST konstructor/invoices/...`).
 *
 * Отдельный модуль, подключённый только в `app.module.ts` конструктора:
 * админка импортирует `KonstructorInvoiceModule` ради сервиса, и контроллер
 * внутри него попал бы в её Swagger (ai/rules/app-api-surface.md).
 * PortalSessionModule даёт guard сессии портала.
 *
 * Ручка «только счёт» (`POST konstructor/invoices/generate`) собирает счёт
 * сервисами КП: OfferWordModule (Word-шаблон, Диск, таймлайн),
 * OfferPdfModule (счёт в PDF), InvoiceNumberGuardModule (сторож номера),
 * InvoiceIssueModule (поток продаж, событие журнала), DocumentGenerateModule
 * (подписи поставок), PBXModule (стадия варианта), ProviderModule (поставщики
 * портала), InvoiceTemplateModule (явный шаблон счёта), RedisModule (замок и
 * ответ по `operationId`).
 *
 * Ссылка на оплату счёта физлица (`POST konstructor/invoices/:id/pay-link`):
 * InvoicePayLinkModule (настройки, сервис ссылок, хранение, таймлайн).
 */
@Module({
    imports: [
        KonstructorInvoiceModule,
        PortalSessionModule,
        OfferWordModule,
        OfferPdfModule,
        InvoiceNumberGuardModule,
        InvoiceIssueModule,
        DocumentGenerateModule,
        PBXModule,
        ProviderModule,
        InvoiceTemplateModule,
        InvoicePayLinkModule,
        RedisModule,
    ],
    controllers: [KonstructorInvoiceApiController, InvoicePayLinkController],
    providers: [
        KonstructorInvoiceApiUseCase,
        KonstructorInvoiceGenerateUseCase,
        InvoicePayLinkUseCase,
        InvoiceGenerateBuildService,
        InvoiceDealSaveService,
        InvoiceOperationService,
        ComplectVariantOfferStageService,
    ],
})
export class KonstructorInvoiceApiModule {}
