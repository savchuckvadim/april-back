import { Module } from '@nestjs/common';
import { PBXModule } from 'src/modules/pbx/pbx.module';
import { RedisModule } from '@/core/redis/redis.module';
import { BxDepartmentModule } from '@lib/bx-department';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { PortalWorkingHoursModule } from '@lib/portal-working-hours';
import { PlansConfigService } from '../services/plans-config.service';
import { PlanDaysCacheService } from './services/plan-days-cache.service';
import { PlanDaysEditService } from './services/plan-days-edit.service';
import { PlanDaysQueryService } from './services/plan-days-query.service';
import { PlanDaysRepository } from './services/plan-days.repository';
import { PlanLegacyImportService } from './services/plan-legacy-import.service';
import { PlanMirrorService } from './services/plan-mirror.service';
import { PlanPeriodService } from './services/plan-period.service';
import { PlansByDayReader } from './services/plans-by-day.reader';

/**
 * Планы по дням (настройка kpi-sales `report_plans_by_day`) — сервисы БЕЗ
 * контроллеров (ai/rules/app-api-surface.md): ручки живут в PlansModule,
 * а отчёт, AI-аналитика и прочие потребители импортируют этот модуль ради
 * `PlanPeriodService` — единственного расчёта плана.
 *
 * Не импортирует ReportModule (тот сам берёт отсюда план для ответа —
 * цикла модулей нет). BxDepartmentModule — ростер отделов продаж для
 * зеркала нормы «для всех» в поля пользователя (его роуты в приложении
 * уже есть — подключён в корне). Prisma — @Global в корне приложения.
 */
@Module({
    imports: [
        PBXModule,
        RedisModule,
        PortalAppSettingsModule,
        PortalWorkingHoursModule,
        BxDepartmentModule,
    ],
    providers: [
        PlansByDayReader,
        PlansConfigService,
        PlanDaysRepository,
        PlanDaysCacheService,
        PlanLegacyImportService,
        PlanPeriodService,
        PlanMirrorService,
        PlanDaysEditService,
        PlanDaysQueryService,
    ],
    exports: [
        PlansByDayReader,
        PlansConfigService,
        PlanPeriodService,
        PlanMirrorService,
        PlanDaysEditService,
        PlanDaysQueryService,
    ],
})
export class PlanDaysModule {}
