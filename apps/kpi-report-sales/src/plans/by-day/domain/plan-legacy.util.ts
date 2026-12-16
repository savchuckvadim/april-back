/**
 * Совместимость с планами в полях пользователя `UF_USR_A_SALES_PLAN_*`
 * (значение на месяц, квартал или год — `periodType` конфига планов,
 * прежний счёт: месячная ставка значение ÷ 1 / 3 / 12, неполный месяц —
 * по календарным дням). Чистые функции.
 *
 * Первый перенос: значение поля сотрудника становится его ЛИЧНОЙ месячной
 * нормой «действует всегда» со ставкой прежнего счёта (месячная норма
 * делится по рабочим дням месяца — полный месяц без отсутствий даёт ровно
 * прежнюю ставку, прошлые месяцы не меняются). Общих норм перенос не
 * создаёт: у кого поле пустое — норм нет, плана как не было, так и нет.
 */
import { planMonthlyRate } from '../../domain/plan-period.util';
import {
    PLAN_PERIOD_TYPE,
    type PlanIndicatorCode,
    type PlanIndicatorSetting,
    type PlanPeriodType,
} from '../../constants/plan-indicators.const';
import type { PlanUserTargetsDto } from '../../dto/plan-targets.dto';
import {
    isPlanFieldValue,
    isPlanUserId,
    PLAN_NORM_PERIOD_UNIT,
    PLAN_NORMS_BEGINNING,
    type PlanNormPeriodUnit,
} from '../constants/plan-days.const';

/** Норма к созданию (без id). */
export interface PlanNormDraft {
    userId: number | null;
    code: PlanIndicatorCode;
    unit: PlanNormPeriodUnit;
    value: number;
    validFrom: string;
    createdBy: number | null;
    /**
     * Момент создания версии (мс): у нормы из журнала — момент сохранения,
     * чтобы более поздняя норма руководителя с той же датой начала не
     * откатывалась. Не задан — момент записи.
     */
    createdAt?: number;
}

export type PlanPeriodConfig = readonly Pick<
    PlanIndicatorSetting,
    'code' | 'periodType'
>[];

/** Деньги и штуки норм — DECIMAL(14,2): два знака после точки. */
export const roundToCents = (value: number): number =>
    Math.round(value * 100) / 100;

/** Период задания плана показателя по конфигу; нет в конфиге — месяц. */
export function periodTypeOf(
    config: PlanPeriodConfig,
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
    config: PlanPeriodConfig,
    code: PlanIndicatorCode,
): number => roundToCents(planMonthlyRate(value, periodTypeOf(config, code)));

/** Значение поля задаёт план: число больше нуля. */
const isPlanned = (value: number | null | undefined): value is number =>
    value !== null && value !== undefined && value > 0;

/**
 * Значение переносится: план задан, сотрудник и значение помещаются в
 * integer-поле (до 2³¹ − 1). Больше — битое значение, перенос его
 * пропускает (`legacyOutOfRange`, warn).
 */
const isTransferable = (
    userId: number,
    value: number | null | undefined,
): value is number =>
    isPlanned(value) && isPlanFieldValue(value) && isPlanUserId(userId);

/**
 * Значения полей → личные нормы первого переноса. Пустое, не число или
 * ≤ 0 — плана не было, нормы нет; вне integer-поля — пропуск.
 */
export function legacyNormDrafts(
    users: readonly PlanUserTargetsDto[],
    config: PlanPeriodConfig,
    createdBy: number | null,
): PlanNormDraft[] {
    return users.flatMap(user =>
        user.values.flatMap(item =>
            isTransferable(user.userId, item.value)
                ? [
                      {
                          userId: user.userId,
                          code: item.code,
                          unit: PLAN_NORM_PERIOD_UNIT.month,
                          value: legacyMonthlyRate(
                              item.value,
                              config,
                              item.code,
                          ),
                          validFrom: PLAN_NORMS_BEGINNING,
                          createdBy,
                      },
                  ]
                : [],
        ),
    );
}

/** Сотрудников, у которых перенос нашёл хоть один план. */
export function legacyMigratedUsers(
    users: readonly PlanUserTargetsDto[],
): number {
    return users.filter(user =>
        user.values.some(item => isTransferable(user.userId, item.value)),
    ).length;
}

/** Заданных значений вне integer-поля — перенос их пропустил. */
export function legacyOutOfRange(users: readonly PlanUserTargetsDto[]): number {
    return users.flatMap(user =>
        user.values.filter(
            item =>
                isPlanned(item.value) &&
                !isTransferable(user.userId, item.value),
        ),
    ).length;
}
