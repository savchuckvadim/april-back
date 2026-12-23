import { Module } from '@nestjs/common';
import { QueueModule } from '@/modules/queue/queue.module';
import { RedisModule } from '@/core/redis/redis.module';
import { KpiDayStoreModule } from '@lib/kpi-day-store';
import { KpiTaskStoreModule } from '@lib/kpi-task-store';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { PortalWorkingHoursModule } from '@lib/portal-working-hours';
import { PortalBackgroundLaneModule } from '../portal-background-lane';
import { DigestPartitionCacheService } from '../digest/cache/digest-partition-cache.service';
import { KpiTaskStoreScheduler } from './cron/task-store.scheduler';
import { KpiTaskStoreQueueProcessor } from './queue/task-store.processor';
import { KpiTaskHistoryWarmUpService } from './services/task-history-warm-up.service';
import { KpiTaskStoreJobRunner } from './services/task-store-job.runner';
import { KpiTaskStoreScheduleMarkService } from './services/task-store-schedule-mark.service';
import { KpiTaskStoreScheduleService } from './services/task-store-schedule.service';
import { KpiTaskStoreLoadModule } from './task-store-load.module';

/**
 * Хранилище задач группы обзвона в kpi-report-sales (задача 5, часть B):
 * расписание (тик раз в минуту, один раз на кластер: ночь 03:30 по поясу
 * портала, днём — дочитка по интервалу), воркер своей очереди
 * `KPI_TASK_STORE` (один проход за раз), фоновая полоса портала, прогрев
 * истории задач для дайджеста. Пользователи ничего не видят; контроллеров
 * нет — ручки в админке (`KpiTaskStoreAdminModule`, apps/admin).
 * `DigestPartitionCacheService` — свой экземпляр кэша дайджеста (только
 * AppCache, без состояния) — без импорта DigestModule и цикла модулей.
 *
 * ПОРЯДОК ВЫКЛАДКИ: kpi-report-sales и admin — вместе и только после
 * миграции 2026_12_23_100000 (open_reloaded_at). До включения режима у
 * портала («Выключено» по умолчанию) к таблицам задач никто не обращается.
 */
@Module({
    imports: [
        QueueModule,
        RedisModule,
        KpiDayStoreModule,
        KpiTaskStoreModule,
        KpiTaskStoreLoadModule,
        PortalAppSettingsModule,
        PortalWorkingHoursModule,
        PortalBackgroundLaneModule,
    ],
    providers: [
        DigestPartitionCacheService,
        KpiTaskHistoryWarmUpService,
        KpiTaskStoreJobRunner,
        KpiTaskStoreQueueProcessor,
        KpiTaskStoreScheduleMarkService,
        KpiTaskStoreScheduleService,
        KpiTaskStoreScheduler,
    ],
})
export class KpiTaskStoreSalesModule {}
