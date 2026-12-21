import { Module } from '@nestjs/common';
import { PrismaModule } from '@lib/core/prisma/prisma.module';
import { RedisModule } from '@lib/core/redis/redis.module';
import { QueueModule } from '@lib/queue';
import { KpiCallFactRepository } from './repositories/kpi-call-fact.repository';
import { KpiDaySyncRepository } from './repositories/kpi-day-sync.repository';
import { KpiDayValueRepository } from './repositories/kpi-day-value.repository';
import { KpiEventFactRepository } from './repositories/kpi-event-fact.repository';
import { KpiDayStoreJobsService } from './services/kpi-day-store-jobs.service';
import { KpiDayStorePortalResolver } from './services/kpi-day-store-portal.resolver';
import { KpiDayStoreStatusService } from './services/kpi-day-store-status.service';

/**
 * Хранилище показателей KPI по дням — сервисы БЕЗ контроллеров
 * (ai/rules/app-api-surface.md): репозитории записей, телефонии по часам
 * и состояния дней, значения-снимки «день × сотрудник» (kpi_day_values),
 * домен → id портала, состояние для админки, постановка загрузки.
 * Подключают kpi-report-sales (загрузка, счёт, сверка) и
 * `KpiDayStoreAdminModule` (ручки только в apps/admin).
 *
 * `QueueModule` — ради `QueueDispatcherService`: админка ставит джобы в
 * свою очередь хранилища `KPI_DAY_STORE`, воркер — в kpi-report-sales;
 * `RedisModule` — маркер «загрузка уже ставится» на портал.
 *
 * ПОРЯДОК ВЫКЛАДКИ: kpi-report-sales и admin выкладываются вместе (CI так и
 * делает) — админка ставит джобы, а выполняет их только воркер
 * kpi-report-sales. Не выкладывать admin отдельно и не откатывать
 * kpi-report-sales один, пока в очереди kpi-day-store есть джобы:
 * старый воркер их не знает.
 */
@Module({
    imports: [PrismaModule, QueueModule, RedisModule],
    providers: [
        KpiEventFactRepository,
        KpiCallFactRepository,
        KpiDaySyncRepository,
        KpiDayValueRepository,
        KpiDayStorePortalResolver,
        KpiDayStoreStatusService,
        KpiDayStoreJobsService,
    ],
    exports: [
        KpiEventFactRepository,
        KpiCallFactRepository,
        KpiDaySyncRepository,
        KpiDayValueRepository,
        KpiDayStorePortalResolver,
        KpiDayStoreStatusService,
        KpiDayStoreJobsService,
    ],
})
export class KpiDayStoreModule {}
