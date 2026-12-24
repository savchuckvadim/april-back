import { Module } from '@nestjs/common';
import { PBXModule } from 'src/modules/pbx/pbx.module';
import { QueueModule } from 'src/modules/queue/queue.module';
import { WsModule } from '@/core/ws/ws.module';
import { RedisModule } from '@/core/redis/redis.module';
import { PortalSessionModule } from '@lib/auth';
import { BxDepartmentModule } from '@lib/bx-department';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { PortalWorkingHoursModule } from '@lib/portal-working-hours';
import { PortalBackgroundLaneModule } from '../portal-background-lane';
import { DayStoreLoadModule } from '../day-store/day-store-load.module';
import { ReportModule } from '../report';
import { DayStoreReportSourceModule } from '../day-store/day-store-report-source.module';
import { KpiTaskStoreSourceModule } from '../task-store/source';
import { KpiDigestController } from './controllers/digest.controller';
import { KpiDigestTasksController } from './controllers/digest-tasks.controller';
import { DigestRefreshScheduler } from './cron/digest-refresh.scheduler';
import { DigestRefreshService } from './services/digest-refresh.service';
import { DigestRefreshSettingsReader } from './services/digest-refresh-settings.reader';
import { KpiDigestQueueProcessor } from './queue/digest.processor';
import { DigestPartitionCacheService } from './cache/digest-partition-cache.service';
import { DigestTasksListService } from './services/digest-tasks-list.service';
import { DigestTasksSettingsReader } from './services/digest-tasks-settings.reader';
import { DigestBuildLockService } from './services/digest-build-lock.service';

/**
 * Дневной дайджест ОП (тег Swagger «Sales Report», ручки
 * kpi-report/digest/get, kpi-report/digest/cache/reset и
 * kpi-report/digest/tasks — задачи за числом).
 *
 * Режим — только очередь: конверт результата в AppCache через
 * ReportResultCacheService (из ReportModule), партиции дня — свой
 * DigestPartitionCacheService, compute — в KpiDigestQueueProcessor.
 * DigestUseCase создаётся per-domain через `new` (правило CLAUDE.md про
 * race condition c this.bitrix); в providers — только @Injectable без
 * bitrix-состояния. Задачи дня: настройка портала (PortalAppSettingsModule —
 * только сервис), график портала (PortalWorkingHoursModule), сессия портала
 * для ручки списка (PortalSessionModule — guard без контроллера). Звонки дня
 * в режиме портала `on` — из хранилища показателей по дням
 * (DayStoreReportSourceModule — то же решение, что у телефонии отчёта).
 * Фоновое обновление готовой копии сегодняшнего дня — DigestRefreshScheduler
 * (крон раз в минуту, один раз на кластер), BxDepartmentModule — ростер
 * отделов продаж для снимка «просрочено».
 * Замки «уже считается» частей дня — Redis (RedisModule,
 * DigestBuildLockService). «Просрочено сейчас», задачи дня и список за
 * числом — из хранилища задач по режиму портала (KpiTaskStoreSourceModule —
 * порт без контроллеров).
 */
@Module({
    imports: [
        PBXModule,
        QueueModule,
        WsModule,
        RedisModule,
        ReportModule,
        DayStoreReportSourceModule,
        DayStoreLoadModule,
        PortalBackgroundLaneModule,
        PortalAppSettingsModule,
        PortalWorkingHoursModule,
        PortalSessionModule,
        BxDepartmentModule,
        KpiTaskStoreSourceModule,
    ],
    controllers: [KpiDigestController, KpiDigestTasksController],
    providers: [
        KpiDigestQueueProcessor,
        DigestPartitionCacheService,
        DigestTasksSettingsReader,
        DigestTasksListService,
        DigestBuildLockService,
        DigestRefreshSettingsReader,
        DigestRefreshService,
        DigestRefreshScheduler,
    ],
})
export class DigestModule {}
