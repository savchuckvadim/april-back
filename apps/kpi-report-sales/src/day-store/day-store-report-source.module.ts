import { Module } from '@nestjs/common';
import { KpiDayStoreModule } from '@lib/kpi-day-store';
import { DayStoreCheckDispatchModule } from './day-store-check-dispatch.module';
import { DayStoreLoadModule } from './day-store-load.module';
import { DayStoreReadinessGate } from './report-source/day-store-readiness.gate';
import { DayStoreReportSource } from './report-source/day-store-report.source';

/**
 * Числа отчёта из хранилища показателей по дням (этап 2, режим `on`):
 * готовность дней, дочитка перед счётом, «Пересчитать». Берут отчёт,
 * статистика звонков, публичная ссылка и AI-аналитика — модуль не
 * зависит от отчёта (цикла нет). Контроллеров нет.
 */
@Module({
    imports: [
        KpiDayStoreModule,
        DayStoreLoadModule,
        DayStoreCheckDispatchModule,
    ],
    providers: [DayStoreReadinessGate, DayStoreReportSource],
    exports: [DayStoreReportSource],
})
export class DayStoreReportSourceModule {}
