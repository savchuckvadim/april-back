import { StorageModule } from '@lib/core/storage/storage.module';
import { LibreOfficeModule } from '@app/konstructor/modules/libre-office';
import { PBXModule } from '@lib/pbx';
import { ProviderModule } from '@lib/portal-lib/konstructor/provider';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { DocumentSupplyReportController } from './controllers/document-supply-report.controller';
import { InitFormService } from './services/init-form.service';
import { GenerateUseCase } from './use-cases/generate.use-case';
import { Module } from '@nestjs/common';
import { SupplyReportDataService } from './services/data/supply-report-data.service';
import { SupplyReportPdfService } from './services/pdf/supply-report-pdf.service';
import { SupplyReportTemplateService } from './services/template/supply-report-template.service';
import { FileLinkModule } from '@lib/core/file-link/file-link.module';
import { DocumentTemplateModule } from '@lib/portal-lib/konstructor/document-template';
import { SupplyReportTemplateSourceService } from './services/template/supply-report-template-source.service';
import { DocumentGenerateModule } from '../document-generate/document-generate.module';
import { ContractSpecificationFormModule } from '../contract/specification-form/contract-specification-form.module';
import { SupplyReportPdfBuildService } from './direct-pdf/services/supply-report-pdf-build.service';
import { SupplyReportPdfModelService } from './direct-pdf/services/supply-report-pdf-model.service';
import { SupplyReportPdfRenderService } from './direct-pdf/services/supply-report-pdf-render.service';

/**
 * `DocumentTemplateModule` — подбор шаблона отчёта из БД, без строки — зонд
 * по storage. Он же приносит `PortalStoreModule` для перехода domain →
 * portal_id.
 */
@Module({
    imports: [
        PBXModule,
        StorageModule,
        LibreOfficeModule,
        ProviderModule,
        FileLinkModule,
        // какие поля отчёта портал считает обязательными
        PortalAppSettingsModule,
        DocumentTemplateModule,
        // общая форма договора и спецификация — одним кодом с contract/specification-form
        ContractSpecificationFormModule,
        // состав пакетов ЭР из каталога
        DocumentGenerateModule,
    ],
    controllers: [DocumentSupplyReportController],
    providers: [
        InitFormService,
        GenerateUseCase,

        SupplyReportDataService,
        SupplyReportPdfService,
        // PDF сразу из данных отчёта (format=pdf): без Word и LibreOffice
        SupplyReportPdfModelService,
        SupplyReportPdfRenderService,
        SupplyReportPdfBuildService,
        SupplyReportTemplateService,
        SupplyReportTemplateSourceService,
    ],
})
export class DocumentSupplyReportModule {}
