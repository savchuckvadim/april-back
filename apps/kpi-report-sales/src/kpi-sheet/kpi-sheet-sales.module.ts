import { Module } from '@nestjs/common';
import { PBXModule } from '@/modules/pbx/pbx.module';
import { QueueModule } from '@/modules/queue/queue.module';
import { RedisModule } from '@/core/redis/redis.module';
import { BxDepartmentModule } from '@lib/bx-department';
import { KpiDayStoreModule } from '@lib/kpi-day-store';
import { KpiSheetModule } from '@lib/kpi-sheet';
import { PortalWorkingHoursModule } from '@lib/portal-working-hours';
import { DayStoreLoadModule } from '../day-store/day-store-load.module';
import { PlanDaysModule } from '../plans/by-day/plan-days.module';
import { PortalViewReaderModule } from '../portal-view/portal-view-reader.module';
import { ReportModule } from '../report/report.module';
import { KpiTaskStoreSourceModule } from '../task-store/source';
import { KpiSheetOverdueScheduler } from './cron/kpi-sheet-overdue.scheduler';
import { KpiSheetScheduler } from './cron/kpi-sheet.scheduler';
import { KpiSheetQueueProcessor } from './queue/kpi-sheet.processor';
import { KpiSheetContextReader } from './rows/kpi-sheet-context.reader';
import { KpiSheetDayDataReader } from './rows/kpi-sheet-day-data.reader';
import { KpiSheetDayRowsBuilder } from './rows/kpi-sheet-day-rows.builder';
import { KpiSheetReadinessService } from './rows/kpi-sheet-readiness.service';
import { KpiSheetDayStateRecorder } from './services/kpi-sheet-day-state.recorder';
import { KpiSheetDeferral } from './services/kpi-sheet-deferral.service';
import { KpiSheetLockService } from './services/kpi-sheet-lock.service';
import { KpiSheetOverdueService } from './services/kpi-sheet-overdue.service';
import { KpiSheetWriteService } from './services/kpi-sheet-write.service';

/**
 * Запись KPI в Google-таблицу клиента — сторона kpi-report-sales (решение
 * владельца 21.12.2026): строки «день × сотрудник» из хранилища
 * показателей, ночная запись и сегодняшние строки по часу портала, снимок
 * «Просрочено на конец дня» в 23:50, воркер своей очереди
 * `kpi-google-sheet` (одна задача за раз). Контроллеров нет — ручки в
 * админке (`KpiSheetAdminModule`, apps/admin). Битрикс — только через
 * PBXService.init внутри вызова.
 *
 * Импорты: KpiSheetModule — настройки, лист и запись (+ транспорт Google);
 * DayStoreLoadModule — дочитка сегодняшнего дня; PlanDaysModule — планы
 * по дням и конфиг планов; ReportModule — вид отчёта (его роуты
 * приложение публикует и так); PortalViewReaderModule — свои названия;
 * PortalWorkingHoursModule — рабочее время для сегодняшних строк;
 * KpiTaskStoreSourceModule — «Просрочено на конец дня» из хранилища задач по
 * режиму портала.
 *
 * ПОРЯДОК ВЫКЛАДКИ: kpi-report-sales и admin выкладываются вместе —
 * админка ставит джобы в новую очередь, выполняет их только этот воркер.
 */
@Module({
    imports: [
        PBXModule,
        QueueModule,
        RedisModule,
        BxDepartmentModule,
        KpiDayStoreModule,
        KpiSheetModule,
        DayStoreLoadModule,
        PlanDaysModule,
        ReportModule,
        PortalViewReaderModule,
        PortalWorkingHoursModule,
        KpiTaskStoreSourceModule,
    ],
    providers: [
        KpiSheetContextReader,
        KpiSheetReadinessService,
        KpiSheetDayDataReader,
        KpiSheetDayRowsBuilder,
        KpiSheetLockService,
        KpiSheetDayStateRecorder,
        KpiSheetDeferral,
        KpiSheetWriteService,
        KpiSheetOverdueService,
        KpiSheetQueueProcessor,
        KpiSheetScheduler,
        KpiSheetOverdueScheduler,
    ],
})
export class KpiSheetSalesModule {}
