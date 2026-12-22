import { Module } from '@nestjs/common';
import { PBXModule } from '@/modules/pbx/pbx.module';
import { RedisModule } from '@/core/redis/redis.module';
import { KpiDayStoreModule } from '@lib/kpi-day-store';
import { DayStoreCallsAvailabilityService } from './calls/services/day-store-calls-availability.service';
import { DayStoreCallsSyncService } from './calls/services/day-store-calls-sync.service';
import { DayStoreCallsTopUpService } from './calls/services/day-store-calls-top-up.service';
import { DayStoreAppUserZoneStore } from './services/day-store-app-user-zone.store';
import { DayStoreLockService } from './services/day-store-lock.service';
import { DayStoreRereadMarkService } from './services/day-store-reread-mark.service';
import { DayStoreSyncService } from './services/day-store-sync.service';
import { DayStoreTopUpRegistry } from './services/day-store-top-up-registry.service';
import { DayStoreTopUpService } from './services/day-store-top-up.service';
import { DayStoreTopUpProgressStore } from './services/day-store-top-up-progress.store';

/**
 * Наполнение хранилища показателей по дням: полная загрузка дней и
 * дочитка — записей «ОП KPI» и телефонии по часам — под одним замком
 * записи портала. Отдельный модуль без отчёта: его берут и DayStoreModule
 * (ночная задача, очередь хранилища), и счёт отчёта из хранилища
 * (дочитка перед счётом, «Пересчитать») — без цикла модулей. Контроллеров
 * нет; Битрикс — только через PBXService.init внутри вызова.
 */
@Module({
    imports: [PBXModule, RedisModule, KpiDayStoreModule],
    providers: [
        DayStoreLockService,
        DayStoreCallsAvailabilityService,
        DayStoreRereadMarkService,
        DayStoreTopUpProgressStore,
        DayStoreAppUserZoneStore,
        DayStoreSyncService,
        DayStoreTopUpService,
        DayStoreCallsSyncService,
        DayStoreCallsTopUpService,
        DayStoreTopUpRegistry,
    ],
    exports: [
        DayStoreLockService,
        DayStoreRereadMarkService,
        DayStoreSyncService,
        DayStoreTopUpService,
        DayStoreCallsSyncService,
        DayStoreCallsTopUpService,
        DayStoreTopUpRegistry,
    ],
})
export class DayStoreLoadModule {}
