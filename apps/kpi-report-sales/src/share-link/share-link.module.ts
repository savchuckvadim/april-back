import { Module } from '@nestjs/common';
import { PBXModule } from 'src/modules/pbx/pbx.module';
import { QueueModule } from 'src/modules/queue/queue.module';
import { RedisModule } from '@/core/redis/redis.module';
import { DownloadModule } from '../download';
import { PortalViewModule } from '../portal-view';
import { ReportModule } from '../report';
import { DayStoreReportSourceModule } from '../day-store/day-store-report-source.module';
import { KpiTaskStoreSourceModule } from '../task-store/source';
import { ShareLinkController } from './controllers/share-link.controller';
import { ShareLinkPublicController } from './controllers/share-link-public.controller';
import { ShareLinkService } from './services/share-link.service';
import { ShareLinkSnapshotService } from './services/share-link-snapshot.service';
import { SharePresenceService } from './services/share-presence.service';
import { ShareLinkRefreshCron } from './services/share-link-refresh.cron';
import { ShareLinkRefreshProcessor } from './queue/share-link.processor';
import { ShareLinkViewReader } from './services/share-link-view.reader';

/**
 * Публичные ссылки на KPI-отчёт (тег Swagger «Share Link» / «Share Link Public»).
 *
 * Метаданные — таблица share_link (Prisma), снимки данных — центральный
 * кэш AppCache (Redis + app_cache, переживает перезагрузку Redis).
 * Обновляемые ссылки пересчитываются по крону через Bull-очередь
 * SALES_KPI_REPORT (ShareLinkRefreshCron → ShareLinkRefreshProcessor).
 *
 * AppCacheService приходит из глобального AppCacheModule (root-модуль),
 * ExcelReportService — из DownloadModule (он уже смонтирован в приложение,
 * повторный импорт контроллеры не дублирует). Use-case'ы отчёта создаются
 * per-вызов через `new` — см. CLAUDE.md про race condition c this.bitrix.
 *
 * PortalViewModule — ради `PortalViewReader`: публичная страница получает
 * свои названия показателей портала (модуль тоже уже смонтирован в
 * приложение, его ручки не дублируются). ReportModule — ради
 * `ReportViewSettingsReader`: снимок считает «К исполнению» и звонки по
 * решению отдельно по настройкам портала, как и сам отчёт;
 * DayStoreReportSourceModule — в режиме хранилища `on` снимок берёт числа
 * из хранилища, как отчёт.
 */
@Module({
    imports: [
        PBXModule,
        QueueModule,
        RedisModule,
        DownloadModule,
        PortalViewModule,
        ReportModule,
        DayStoreReportSourceModule,
        KpiTaskStoreSourceModule,
    ],
    controllers: [ShareLinkController, ShareLinkPublicController],
    providers: [
        ShareLinkService,
        ShareLinkSnapshotService,
        SharePresenceService,
        ShareLinkViewReader,
        ShareLinkRefreshCron,
        ShareLinkRefreshProcessor,
    ],
})
export class ShareLinkModule {}
