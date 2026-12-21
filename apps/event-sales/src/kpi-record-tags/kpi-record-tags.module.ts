import { Module } from '@nestjs/common';
import { PBXModule } from '@/modules/pbx/pbx.module';
import { RedisModule } from '@lib/core/redis/redis.module';
import { PortalSessionModule } from '@lib/auth';
import { BxDepartmentModule } from '@lib/bx-department';
import { KpiDayStoreModule } from '@lib/kpi-day-store';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings/portal-app-settings.module';
import { EventReportSettingsResolver } from '../event-report/services/settings/event-report-settings.resolver';
import { SaleSourceFinanceCacheService } from '../event-report/services/sale-source/sale-source-finance-cache.service';
import { KpiListRowLock } from '../shared/kpi-list-flow/services/kpi-list-row-lock.service';
import { KpiRecordTagsController } from './controllers/kpi-record-tags.controller';
import { KpiRecordTagsAccessService } from './services/kpi-record-tags-access.service';
import { KpiRecordAppUserZoneService } from './services/kpi-record-app-user-zone.service';
import { KpiRecordTagsJournalService } from './services/kpi-record-tags-journal.service';
import { KpiRecordTagsStoreService } from './services/kpi-record-tags-store.service';
import { KpiRecordTagsAftermath } from './use-cases/kpi-record-tags.aftermath';
import { KpiRecordTagsOptionsUseCase } from './use-cases/kpi-record-tags-options.use-case';
import { KpiRecordTagsSaveUseCase } from './use-cases/kpi-record-tags-save.use-case';
import { KpiRecordTagsTargetLoader } from './use-cases/kpi-record-tags-target.loader';

/**
 * «Изменить признаки» (решение владельца 21.12.2026): правка признаков и
 * источника продажи уже отправленного отчёта. Модуль приложения
 * event-sales — ручки нужны только «Звонкам» (ai/rules/app-api-surface.md).
 *
 * Все @Injectable — без bitrix-состояния: инстанс домена берётся в
 * загрузчике через `pbx.init(domain)` и едет дальше аргументом; читатель и
 * писатель строк создаются `new` рядом с ним. AppCacheService — из
 * глобального AppCacheServiceModule приложения.
 */
@Module({
    imports: [
        PBXModule,
        RedisModule,
        PortalSessionModule,
        // Каталог признаков, обязательный источник, режим хранилища.
        PortalAppSettingsModule,
        // Суперпользователь и структура отдела продаж — права.
        BxDepartmentModule,
        // Строки хранилища показателей — признаки сразу после правки.
        KpiDayStoreModule,
    ],
    controllers: [KpiRecordTagsController],
    providers: [
        EventReportSettingsResolver,
        KpiListRowLock,
        SaleSourceFinanceCacheService,
        KpiRecordTagsAccessService,
        KpiRecordAppUserZoneService,
        KpiRecordTagsJournalService,
        KpiRecordTagsStoreService,
        KpiRecordTagsTargetLoader,
        KpiRecordTagsAftermath,
        KpiRecordTagsOptionsUseCase,
        KpiRecordTagsSaveUseCase,
    ],
})
export class KpiRecordTagsModule {}
