import { Module } from '@nestjs/common';
import { PrismaModule } from '@lib/core/prisma/prisma.module';
import { RedisModule } from '@lib/core/redis/redis.module';
import { KpiDayStoreModule } from '@lib/kpi-day-store';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { QueueModule } from '@lib/queue';
import { KpiTaskFactRepository } from './repositories/kpi-task-fact.repository';
import { KpiTaskSyncRepository } from './repositories/kpi-task-sync.repository';
import { KpiTaskStoreJobsService } from './services/kpi-task-store-jobs.service';
import { KpiTaskStoreSettingsReader } from './services/kpi-task-store-settings.reader';
import { KpiTaskStoreStatusService } from './services/kpi-task-store-status.service';

/**
 * Хранилище задач группы обзвона — сервисы БЕЗ контроллеров
 * (ai/rules/app-api-surface.md): репозитории строк задач и состояния
 * загрузки, настройки портала, состояние для админки, постановка
 * проходов. Подключают kpi-report-sales (загрузка, расписание,
 * потребители) и `KpiTaskStoreAdminModule` (ручки только в apps/admin).
 *
 * `KpiDayStoreModule` — ради `KpiDayStorePortalResolver` (домен → id
 * портала), `QueueModule` — ради `QueueDispatcherService` (своя очередь
 * `KPI_TASK_STORE`, воркер — в kpi-report-sales), `RedisModule` — маркер
 * «перечитка уже ставится», `PortalAppSettingsModule` — режим и интервал.
 *
 * ПОРЯДОК ВЫКЛАДКИ: kpi-report-sales и admin выкладываются вместе —
 * админка ставит джобы в новую очередь kpi-task-store, выполняет их только
 * воркер kpi-report-sales. До применения миграций таблиц задач режим у
 * порталов — «Выключено»: тогда к таблицам никто не обращается.
 */
@Module({
    imports: [
        PrismaModule,
        QueueModule,
        RedisModule,
        KpiDayStoreModule,
        PortalAppSettingsModule,
    ],
    providers: [
        KpiTaskFactRepository,
        KpiTaskSyncRepository,
        KpiTaskStoreSettingsReader,
        KpiTaskStoreStatusService,
        KpiTaskStoreJobsService,
    ],
    exports: [
        KpiTaskFactRepository,
        KpiTaskSyncRepository,
        KpiTaskStoreSettingsReader,
        KpiTaskStoreStatusService,
        KpiTaskStoreJobsService,
    ],
})
export class KpiTaskStoreModule {}
