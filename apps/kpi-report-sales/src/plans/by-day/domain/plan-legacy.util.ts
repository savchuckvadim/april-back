/**
 * Совместимость с планами в полях пользователя `UF_USR_A_SALES_PLAN_*`
 * (значение на месяц, квартал или год — `periodType` конфига планов,
 * прежний счёт: месячная ставка значение ÷ 1 / 3 / 12, неполный месяц —
 * по календарным дням). Чистые функции.
 *
 * Перенос: значение поля становится ЛИЧНОЙ МЕСЯЧНОЙ нормой «действует
 * всегда» со ставкой прежнего счёта. Месячная норма делится по рабочим
 * дням месяца, поэтому полный месяц без отсутствий даёт ровно прежнюю
 * ставку — прошлые месяцы не меняются (квартальная или годовая норма
 * делилась бы по рабочим дням квартала и месяцы разошлись бы с прежними).
 *
 * Зеркало: действующий месячный план сотрудника пишется обратно в поле в
 * том периоде, который ждут старые потребители: месяц × 1 / 3 / 12 —
 * прежний счёт за текущий месяц даёт ровно его.
 */
import {
    PLAN_MONTHS_IN_PERIOD,
    planMonthlyRate,
} from '../../domain/plan-period.util';
import {
    PLAN_PERIOD_TYPE,
    type PlanIndicatorCode,
    type PlanIndicatorSetting,
    type PlanPeriodType,
} from '../../constants/plan-indicators.const';
import type { PlanUserTargetsDto } from '../../dto/plan-targets.dto';
import {
    PLAN_NORM_PERIOD_UNIT,
    PLAN_NORMS_BEGINNING,
    type PlanNormPeriodUnit,
} from '../constants/plan-days.const';

/** Норма к созданию (без id и меток времени). */
export interface PlanNormDraft {
    userId: number | null;
    code: PlanIndicatorCode;
    unit: PlanNormPeriodUnit;
    value: number;
    validFrom: string;
    createdBy: number | null;
}

/** Деньги и штуки норм — DECIMAL(14,2): два знака после точки. */
export const roundToCents = (value: number): number =>
    Math.round(value * 100) / 100;

/** Период задания плана показателя по конфигу; нет в конфиге — месяц. */
export function periodTypeOf(
    config: readonly Pick<PlanIndicatorSetting, 'code' | 'periodType'>[],
    code: PlanIndicatorCode,
): PlanPeriodType {
    return (
        config.find(item => item.code === code)?.periodType ??
        PLAN_PERIOD_TYPE.month
    );
}

/**
 * Значения полей пользователя → нормы переноса. Пустое, не число или
 * ≤ 0 — плана не было, нормы нет (как прежний счёт: «не задан»).
 */
export function legacyNormDrafts(
    targets: readonly PlanUserTargetsDto[],
    config: readonly Pick<PlanIndicatorSetting, 'code' | 'periodType'>[],
    createdBy: number | null,
): PlanNormDraft[] {
    return targets.flatMap(user =>
        user.values.flatMap(item => {
            if (item.value === null || !(item.value > 0)) return [];
            return [
                {
                    userId: user.userId,
                    code: item.code,
                    unit: PLAN_NORM_PERIOD_UNIT.month,
                    value: roundToCents(
                        planMonthlyRate(
                            item.value,
                            periodTypeOf(config, item.code),
                        ),
                    ),
                    validFrom: PLAN_NORMS_BEGINNING,
                    createdBy,
                },
            ];
        }),
    );
}

/**
 * Месячный план → значение поля пользователя в периоде задания плана;
 * плана нет — null (поле очищается).
 */
export function mirrorFieldValue(
    monthPlan: number | null,
    periodType: PlanPeriodType,
): number | null {
    if (monthPlan === null) return null;
    return roundToCents(monthPlan * PLAN_MONTHS_IN_PERIOD[periodType]);
}
