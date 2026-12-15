/**
 * Совместимость с планами в полях пользователя `UF_USR_A_SALES_PLAN_*`
 * (значение на месяц, квартал или год — `periodType` конфига планов,
 * прежний счёт: месячная ставка значение ÷ 1 / 3 / 12, неполный месяц —
 * по календарным дням). Чистые функции.
 *
 * Перенос: значение поля становится МЕСЯЧНОЙ нормой «действует всегда» со
 * ставкой прежнего счёта (месячная норма делится по рабочим дням месяца —
 * полный месяц без отсутствий даёт ровно прежнюю ставку, прошлые месяцы
 * не меняются). Одинаковый показатель у всех перенесённых сотрудников
 * (не меньше двух) — одна норма «для всех», иначе личные.
 *
 * Зеркало: месячный план ПО НОРМАМ пишется в поле целым числом в периоде,
 * который ждут старые потребители: месяц × 1 / 3 / 12.
 *
 * Сверка после выключения: поле, не равное тому, что записало бы зеркало,
 * меняли в обход норм — оно становится личной месячной нормой с начала
 * текущего месяца (история не трогается).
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
import type { PlanNormRecord, PlanPeriodResult } from './plan-days.types';

/** Норма к созданию (без id и меток времени). */
export interface PlanNormDraft {
    userId: number | null;
    code: PlanIndicatorCode;
    unit: PlanNormPeriodUnit;
    value: number;
    validFrom: string;
    createdBy: number | null;
}

type PeriodConfig = readonly Pick<
    PlanIndicatorSetting,
    'code' | 'periodType'
>[];

/** Сколько сотрудников с одинаковым значением нужно для общей нормы. */
export const PLAN_COMMON_NORM_MIN_USERS = 2;

/** Деньги и штуки норм — DECIMAL(14,2): два знака после точки. */
export const roundToCents = (value: number): number =>
    Math.round(value * 100) / 100;

/** Период задания плана показателя по конфигу; нет в конфиге — месяц. */
export function periodTypeOf(
    config: PeriodConfig,
    code: PlanIndicatorCode,
): PlanPeriodType {
    return (
        config.find(item => item.code === code)?.periodType ??
        PLAN_PERIOD_TYPE.month
    );
}

/** Значение поля → месячная ставка прежнего счёта (до копеек). */
export const legacyMonthlyRate = (
    value: number,
    config: PeriodConfig,
    code: PlanIndicatorCode,
): number => roundToCents(planMonthlyRate(value, periodTypeOf(config, code)));

const monthNorm = (
    userId: number | null,
    code: PlanIndicatorCode,
    value: number,
    validFrom: string,
    createdBy: number | null,
): PlanNormDraft => ({
    userId,
    code,
    unit: PLAN_NORM_PERIOD_UNIT.month,
    value,
    validFrom,
    createdBy,
});

/**
 * Значения полей → нормы переноса. Пустое, не число или ≤ 0 — плана не
 * было, нормы нет. Показатель, одинаковый у всех перенесённых сотрудников
 * (у кого задан хоть один план; не меньше двух), — одна норма «для всех».
 */
export function legacyNormDrafts(
    users: readonly PlanUserTargetsDto[],
    config: PeriodConfig,
    createdBy: number | null,
): PlanNormDraft[] {
    const migrated = users.filter(user =>
        user.values.some(item => item.value !== null && item.value > 0),
    );
    const codes = [
        ...new Set(migrated.flatMap(user => user.values.map(v => v.code))),
    ];
    return codes.flatMap(code => {
        const rates = migrated.map(user => {
            const value = user.values.find(item => item.code === code)?.value;
            return value !== null && value !== undefined && value > 0
                ? legacyMonthlyRate(value, config, code)
                : null;
        });
        const first = rates[0];
        const shared =
            migrated.length >= PLAN_COMMON_NORM_MIN_USERS &&
            first !== null &&
            first !== undefined &&
            rates.every(rate => rate === first);
        if (shared) {
            return [
                monthNorm(null, code, first, PLAN_NORMS_BEGINNING, createdBy),
            ];
        }
        return migrated.flatMap((user, index) => {
            const rate = rates[index];
            return rate === null || rate === undefined
                ? []
                : [
                      monthNorm(
                          user.userId,
                          code,
                          rate,
                          PLAN_NORMS_BEGINNING,
                          createdBy,
                      ),
                  ];
        });
    });
}

/**
 * Месячный план по нормам → значение поля пользователя: целое число в
 * периоде задания плана (× 1 / 3 / 12); плана нет — null.
 */
export function mirrorFieldValue(
    monthPlan: number | null,
    periodType: PlanPeriodType,
): number | null {
    if (monthPlan === null) return null;
    return Math.round(monthPlan * PLAN_MONTHS_IN_PERIOD[periodType]);
}

/** План сотрудника по показателю из расчёта; нет — null. */
export function planOf(
    result: PlanPeriodResult | null,
    userId: number,
    code: PlanIndicatorCode,
): number | null {
    const user = result?.users.find(item => item.userId === userId);
    return user?.values.find(item => item.code === code)?.plan ?? null;
}

/** Что сверка сравнивает с полями: планы месяцев, которые писало зеркало. */
export interface PlanReconcileInput {
    users: readonly PlanUserTargetsDto[];
    config: PeriodConfig;
    /** План по нормам за текущий месяц. */
    current: PlanPeriodResult;
    /** План по нормам за месяц последней записи зеркала; нет — null. */
    lastMirrored: PlanPeriodResult | null;
    /** Начало текущего месяца — дата начала новых личных норм. */
    monthStart: string;
    /** Уже созданные нормы — не дублировать. */
    existing: readonly PlanNormRecord[];
    createdBy: number | null;
}

/**
 * Сверка полей с нормами: поле > 0, не равное значению зеркала ни за
 * текущий месяц, ни за месяц последней записи, — личная месячная норма
 * со ставкой поля с начала текущего месяца. Такая же норма уже есть —
 * пропуск.
 */
export function reconcileNormDrafts(
    input: PlanReconcileInput,
): PlanNormDraft[] {
    return input.users.flatMap(user =>
        user.values.flatMap(item => {
            if (item.value === null || !(item.value > 0)) return [];
            const periodType = periodTypeOf(input.config, item.code);
            const expected = [input.current, input.lastMirrored].map(result =>
                mirrorFieldValue(
                    planOf(result, user.userId, item.code),
                    periodType,
                ),
            );
            if (expected.includes(item.value)) return [];
            const rate = legacyMonthlyRate(item.value, input.config, item.code);
            const duplicate = input.existing.some(
                norm =>
                    norm.userId === user.userId &&
                    norm.code === item.code &&
                    norm.validFrom === input.monthStart &&
                    norm.unit === PLAN_NORM_PERIOD_UNIT.month &&
                    norm.value === rate,
            );
            return duplicate
                ? []
                : [
                      monthNorm(
                          user.userId,
                          item.code,
                          rate,
                          input.monthStart,
                          input.createdBy,
                      ),
                  ];
        }),
    );
}
