import { Module } from '@nestjs/common';
import { PBXModule } from '@/modules/pbx/pbx.module';
import { RedisModule } from '@/core/redis/redis.module';
import { KpiDayStoreModule } from '@lib/kpi-day-store';
import { KpiTaskStoreModule } from '@lib/kpi-task-store';
import { KpiTaskStoreEntryDeltaService } from './services/task-store-entry-delta.service';
import { KpiTaskStoreLockService } from './services/task-store-lock.service';
import { KpiTaskStorePassService } from './services/task-store-pass.service';

/**
 * Проходы хранилища задач группы обзвона (полная перечитка, перечитка
 * открытых, дочитка) под замком портала и короткая дочитка на входе —
 * отдельный модуль без расписания и воркера: его берут и
 * `KpiTaskStoreSalesModule` (ночь, день, очередь), и потребители части C
 * (отчёт, дайджест, лист Google) — без цикла модулей. Контроллеров нет;
 * Битрикс — только через PBXService.init внутри вызова.
 */
@Module({
    imports: [PBXModule, RedisModule, KpiDayStoreModule, KpiTaskStoreModule],
    providers: [
        KpiTaskStoreLockService,
        KpiTaskStorePassService,
        KpiTaskStoreEntryDeltaService,
    ],
    exports: [
        KpiTaskStoreLockService,
        KpiTaskStorePassService,
        KpiTaskStoreEntryDeltaService,
    ],
})
export class KpiTaskStoreLoadModule {}
