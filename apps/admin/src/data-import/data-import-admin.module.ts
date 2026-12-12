import { Module } from '@nestjs/common';
import { PBXModule } from '@lib/pbx/pbx.module';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { PortalStoreModule } from '@lib/portal-lib/store/portal-store.module';
import { PbxCompanyFieldInstallModule } from '@app/pbx-install/company/pbx-company-field-install.module';
import { DataImportFieldsAdminController } from './data-import-fields-admin.controller';
import { DataImportFieldMapStore } from './services/data-import-field-map.store';
import { DataImportPortalFieldsReader } from './services/data-import-portal-fields.reader';
import { DataImportFieldsReportService } from './services/data-import-fields-report.service';
import { DataImportFieldMappingService } from './services/data-import-field-mapping.service';
import { DataImportFieldInstallService } from './services/data-import-field-install.service';

/**
 * Админка полей «Загрузки данных» kpi-sales (страница «Импорт данных»):
 * сопоставление колонок импорта с полями компании портала и установка
 * наших полей. Подключается ТОЛЬКО в apps/admin (ai/rules/app-api-surface.md);
 * логика статусов — в @lib/data-import, установка — штатный установщик
 * полей компании из pbx-install (модуль без контроллеров).
 */
@Module({
    imports: [
        PBXModule,
        PortalAppSettingsModule,
        PortalStoreModule,
        PbxCompanyFieldInstallModule,
    ],
    providers: [
        DataImportFieldMapStore,
        DataImportPortalFieldsReader,
        DataImportFieldsReportService,
        DataImportFieldMappingService,
        DataImportFieldInstallService,
    ],
    controllers: [DataImportFieldsAdminController],
})
export class DataImportAdminModule {}
