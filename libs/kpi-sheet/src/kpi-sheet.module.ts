import { Module } from '@nestjs/common';
import { RedisModule } from '@lib/core/redis/redis.module';
import { GoogleSheetsModule } from '@lib/google-sheets';
import { KpiDayStoreModule } from '@lib/kpi-day-store';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { QueueModule } from '@lib/queue';
import { KpiSheetCheckService } from './services/kpi-sheet-check.service';
import { KpiSheetJobsService } from './services/kpi-sheet-jobs.service';
import { KpiSheetSettingsReader } from './services/kpi-sheet-settings.reader';
import { KpiSheetStatusService } from './services/kpi-sheet-status.service';
import { KpiSheetTabService } from './services/kpi-sheet-tab.service';
import { KpiSheetWriter } from './services/kpi-sheet-writer.service';

/**
 * Запись KPI в Google-таблицу клиента — общий контракт admin и
 * kpi-report-sales, только сервисы БЕЗ контроллеров
 * (ai/rules/app-api-surface.md): читатель настроек, наш лист и запись
 * таблицы по коду колонок, проверка доступа, состояние дней, постановка
 * «Записать сейчас». Строки дня собирает и пишет воркер kpi-report-sales
 * (apps/kpi-report-sales/src/kpi-sheet); ручки — `KpiSheetAdminModule`
 * (только apps/admin).
 *
 * ПОРЯДОК ВЫКЛАДКИ: kpi-report-sales и admin выкладываются вместе — новая
 * очередь `kpi-google-sheet`: админка ставит джобы, выполняет их только
 * воркер kpi-report-sales.
 */
@Module({
    imports: [
        GoogleSheetsModule,
        KpiDayStoreModule,
        PortalAppSettingsModule,
        QueueModule,
        RedisModule,
    ],
    providers: [
        KpiSheetSettingsReader,
        KpiSheetTabService,
        KpiSheetWriter,
        KpiSheetCheckService,
        KpiSheetStatusService,
        KpiSheetJobsService,
    ],
    exports: [
        GoogleSheetsModule,
        KpiSheetSettingsReader,
        KpiSheetTabService,
        KpiSheetWriter,
        KpiSheetCheckService,
        KpiSheetStatusService,
        KpiSheetJobsService,
    ],
})
export class KpiSheetModule {}
