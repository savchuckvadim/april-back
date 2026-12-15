import { Module } from '@nestjs/common';
import { QueueModule } from '@/modules/queue/queue.module';
import { KpiDayStoreModule } from '@lib/kpi-day-store';
import { DayStoreCheckDispatchModule } from './day-store-check-dispatch.module';
import { DayStoreLoadModule } from './day-store-load.module';
import { DayStoreReadinessGate } from './report-source/day-store-readiness.gate';
import { DayStoreReportSource } from './report-source/day-store-report.source';

/**
 * Числа отчёта из хранилища показателей по дням (этап 2, режим `on`):
 * готовность дней, дочитка перед счётом, «Пересчитать» (джоба перечитки в
 * очередь хранилища — QueueModule). Берут отчёт, статистика звонков, эфир
 * и публичная ссылка — модуль не зависит от отчёта (цикла нет).
 * Контроллеров нет.
 */
@Module({
    imports: [
        QueueModule,
        KpiDayStoreModule,
        DayStoreLoadModule,
        DayStoreCheckDispatchModule,
    ],
    providers: [DayStoreReadinessGate, DayStoreReportSource],
    exports: [DayStoreReportSource],
})
export class DayStoreReportSourceModule {}
