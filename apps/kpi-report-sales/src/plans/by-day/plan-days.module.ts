import { Module } from '@nestjs/common';
import { PBXModule } from 'src/modules/pbx/pbx.module';
import { QueueModule } from 'src/modules/queue/queue.module';
import { RedisModule } from '@/core/redis/redis.module';
import { BxDepartmentModule } from '@lib/bx-department';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { PortalWorkingHoursModule } from '@lib/portal-working-hours';
import { RuWorkCalendarModule } from '@lib/ru-work-calendar';
import { PlansConfigService } from '../services/plans-config.service';
import { PlanCalcService } from './services/plan-calc.service';
import { PlanDaysCacheService } from './services/plan-days-cache.service';
import { PlanDaysEditService } from './services/plan-days-edit.service';
import { PlanDaysQueryService } from './services/plan-days-query.service';
import { PlanDaysRepository } from './services/plan-days.repository';
import { PlanFieldsSyncService } from './services/plan-fields-sync.service';
import { PlanJournalRepository } from './services/plan-journal.repository';
import { PlanJournalService } from './services/plan-journal.service';
import { PlanLockService } from './services/plan-lock.service';
import { PlanMirrorCalendarWaitService } from './services/plan-mirror-calendar-wait.service';
import { PlanMirrorQueue } from './services/plan-mirror.queue';
import { PlanMirrorService } from './services/plan-mirror.service';
import { PlanNormChangeRepository } from './services/plan-norm-change.repository';
import { PlanNormCommonService } from './services/plan-norm-common.service';
import { PlanPeriodService } from './services/plan-period.service';
import { PlanRosterService } from './services/plan-roster.service';
import { PlanStateRepository } from './services/plan-state.repository';
import { PlanWorkCalendarService } from './services/plan-work-calendar.service';
import { PlansByDayReader } from './services/plans-by-day.reader';

/**
 * Планы по дням (настройка kpi-sales `report_plans_by_day`) — сервисы БЕЗ
 * контроллеров (ai/rules/app-api-surface.md): ручки, воркер и крон зеркала
 * живут в PlansModule, а отчёт, AI-аналитика и прочие потребители
 * импортируют этот модуль ради `PlanPeriodService` — единственной точки
 * плана.
 *
 * Не импортирует ReportModule (тот сам берёт отсюда план для ответа —
 * цикла модулей нет). BxDepartmentModule — ростер отделов продаж для
 * зеркала (его роуты в приложении уже есть — подключён в корне);
 * QueueModule — постановка зеркала в очередь; RedisModule — замки, кэш
 * расчёта, круги задач зеркала и момент первого отказа календаря
 * зеркала; RuWorkCalendarModule — переносы рабочих дней РФ. Prisma —
 * @Global в корне приложения.
 */
@Module({
    imports: [
        PBXModule,
        QueueModule,
        RedisModule,
        PortalAppSettingsModule,
        PortalWorkingHoursModule,
        RuWorkCalendarModule,
        BxDepartmentModule,
    ],
    providers: [
        PlansByDayReader,
        PlansConfigService,
        PlanDaysRepository,
        PlanStateRepository,
        PlanDaysCacheService,
        PlanLockService,
        PlanWorkCalendarService,
        PlanCalcService,
        PlanFieldsSyncService,
        PlanJournalRepository,
        PlanJournalService,
        PlanPeriodService,
        PlanRosterService,
        PlanMirrorService,
        PlanMirrorQueue,
        PlanMirrorCalendarWaitService,
        PlanDaysEditService,
        PlanDaysQueryService,
        PlanNormChangeRepository,
        PlanNormCommonService,
    ],
    exports: [
        PlansByDayReader,
        PlansConfigService,
        PlanDaysRepository,
        PlanStateRepository,
        PlanFieldsSyncService,
        PlanJournalService,
        PlanPeriodService,
        PlanRosterService,
        PlanMirrorService,
        PlanMirrorQueue,
        PlanMirrorCalendarWaitService,
        PlanDaysEditService,
        PlanDaysQueryService,
        PlanNormCommonService,
    ],
})
export class PlanDaysModule {}
