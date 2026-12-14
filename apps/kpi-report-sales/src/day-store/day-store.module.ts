import { Module } from '@nestjs/common';
import { PBXModule } from '@/modules/pbx/pbx.module';
import { QueueModule } from '@/modules/queue/queue.module';
import { RedisModule } from '@/core/redis/redis.module';
import { BxDepartmentModule } from '@lib/bx-department';
import { KpiDayStoreModule } from '@lib/kpi-day-store';
import { ReportModule } from '../report/report.module';
import { DayStoreNightlyScheduler } from './cron/day-store-nightly.scheduler';
import { DayStoreCheckDispatchModule } from './day-store-check-dispatch.module';
import { DayStoreQueueProcessor } from './queue/day-store.processor';
import { DayStoreCheckService } from './services/day-store-check.service';
import { DayStoreLockService } from './services/day-store-lock.service';
import { DayStoreNightlyService } from './services/day-store-nightly.service';
import { DayStoreSelfCheckService } from './services/day-store-self-check.service';
import { DayStoreSyncService } from './services/day-store-sync.service';
import { DayStoreTopUpService } from './services/day-store-top-up.service';
import { DayStoreTopUpProgressStore } from './services/day-store-top-up-progress.store';

/**
 * Хранилище показателей KPI по дням, этап 1а (решение владельца
 * 14.12.2026): полная загрузка дней (`DayStoreSyncService`), дочитка
 * (`DayStoreTopUpService`), ночная задача по местному часу портала
 * (дочитка → перечитка трёх дней → догон пропусков → самопроверка), воркер
 * своей очереди `KPI_DAY_STORE` (одна задача за раз) и сверка отчёта со
 * счётом из хранилища. Пользователи ничего не видят; контроллеров нет —
 * ручки хранилища в админке (`KpiDayStoreAdminModule`, apps/admin).
 *
 * Импорты: ReportModule — настройки вида отчёта для самопроверки (сама
 * постановка сверки из воркера отчёта — в `DayStoreCheckDispatchModule`,
 * без цикла); BxDepartmentModule — сотрудники отделов продаж (его роуты
 * приложение публикует и так). Битрикс — только через PBXService.init
 * внутри вызова; в провайдерах нет bitrix-состояния (CLAUDE.md).
 *
 * ПОРЯДОК ВЫКЛАДКИ: kpi-report-sales и admin выкладываются вместе (CI так и
 * делает) — админка ставит джобы, а выполняет их только воркер
 * kpi-report-sales. Не выкладывать admin отдельно и не откатывать
 * kpi-report-sales один, пока в очереди kpi-day-store есть джобы:
 * старый воркер их не знает.
 */
@Module({
    imports: [
        PBXModule,
        QueueModule,
        RedisModule,
        BxDepartmentModule,
        KpiDayStoreModule,
        DayStoreCheckDispatchModule,
        ReportModule,
    ],
    providers: [
        DayStoreLockService,
        DayStoreTopUpProgressStore,
        DayStoreSyncService,
        DayStoreTopUpService,
        DayStoreCheckService,
        DayStoreSelfCheckService,
        DayStoreNightlyService,
        DayStoreQueueProcessor,
        DayStoreNightlyScheduler,
    ],
})
export class DayStoreModule {}
