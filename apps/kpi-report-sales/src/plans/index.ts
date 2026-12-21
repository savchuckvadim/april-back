export { PlansModule } from './plans.module';

// Публичный API фичи для соседних модулей (план AI-аналитики, 6.1):
// сервисы планов non-injectable (`new PlanTargetsService(bitrix)`),
// каталог показателей — единственный источник кодов планов. Конфиг
// портала (PlansConfigService) держит только prisma — AI-аналитика
// создаёт его вручную (PlansModule несёт контроллер, импортировать его
// нельзя — ai/rules/app-api-surface.md). Пересчёт плана на период и отбор
// включённых показателей — те же правила, что у фронтового блока «Планы».
export { PlanTargetsService } from './domain/plan-targets.service';
export { PlanUserFieldsService } from './domain/plan-user-fields.service';
export { PlansConfigService } from './services/plans-config.service';
// Планы по дням (report_plans_by_day): сервисы без контроллеров — модуль
// можно импортировать потребителям (отчёт, AI-аналитика); расчёт плана —
// только PlanPeriodService.
export { PlanDaysModule } from './by-day/plan-days.module';
export { PlanPeriodService } from './by-day/services/plan-period.service';
export { PlansByDayReader } from './by-day/services/plans-by-day.reader';
export { roundToCents } from './by-day/domain/plan-legacy.util';
export { planNormPeriodOf } from './by-day/domain/plan-calendar.util';
export { PLAN_NORM_PERIOD_UNIT } from './by-day/constants/plan-days.const';
export type {
    PlanPeriodResult,
    PlanUserValues,
} from './by-day/domain/plan-days.types';
export { planForRange, planMonthlyRate } from './domain/plan-period.util';
export { enabledPlanIndicators } from './domain/enabled-plan-indicators.util';
export type { EnabledPlanIndicator } from './domain/enabled-plan-indicators.util';
export {
    PLAN_FACT_SOURCE,
    PLAN_FACT_SOURCES,
    PLAN_INDICATORS,
    PLAN_INDICATOR_CODES,
    PLAN_INDICATOR_CODE_LIST,
    PLAN_PERIOD_TYPES,
    PLAN_UNITS,
    findPlanIndicator,
    planIndicatorUfName,
} from './constants/plan-indicators.const';
export type {
    PlanFactSource,
    PlanIndicatorCode,
    PlanIndicatorDef,
    PlanIndicatorSetting,
    PlanPeriodType,
    PlanUnit,
} from './constants/plan-indicators.const';
export type {
    PlanTargetValueDto,
    PlanUserTargetsDto,
} from './dto/plan-targets.dto';
