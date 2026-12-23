import { Module } from '@nestjs/common';
import { KpiDayStoreModule } from '@lib/kpi-day-store';
import { KpiTaskStoreModule } from '@lib/kpi-task-store';
import { KpiTaskStoreLoadModule } from '../task-store-load.module';
import { KpiTaskStoreSource } from './kpi-task-store.source';

/**
 * Порт хранилища задач для потребителей (отчёт, дайджест, лист Google) —
 * без расписания, воркера и контроллеров: его импортируют ReportModule,
 * DigestModule и KpiSheetSalesModule, не таща за собой
 * `KpiTaskStoreSalesModule` (тот сам импортирует файлы дайджеста — был бы
 * круг). Потребители импортируют этот файл напрямую, не `task-store/index`.
 */
@Module({
    imports: [KpiDayStoreModule, KpiTaskStoreModule, KpiTaskStoreLoadModule],
    providers: [KpiTaskStoreSource],
    exports: [KpiTaskStoreSource],
})
export class KpiTaskStoreSourceModule {}
