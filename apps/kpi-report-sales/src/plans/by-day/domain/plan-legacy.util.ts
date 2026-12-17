/**
 * Совместимость с планами в полях пользователя `UF_USR_A_SALES_PLAN_*`
 * (значение на месяц, квартал или год — `periodType` конфига планов,
 * прежний счёт: месячная ставка значение ÷ 1 / 3 / 12, неполный месяц —
 * по календарным дням). Чистые функции.
 *
 * Первый перенос: значение поля сотрудника становится его ЛИЧНОЙ месячной
 * нормой «действует всегда» со ставкой прежнего счёта (месячная норма
 * делится по рабочим дням месяца — полный месяц без отсутствий даёт ровно
 * прежнюю ставку, прошлые месяцы не меняются). У кого поле пустое — норм
 * нет, плана как не было, так и нет.
 *
 * Одна общая норма вместо личных: если у ВСЕХ сотрудников ростера
 * (активные сотрудники продаж) по показателю одно и то же заданное
 * значение — переносится одна норма «для всех» «действует всегда», личные
 * не заводятся (кроме тех, у кого вне ростера значение другое — им своя
 * личная, чтобы их прошлые месяцы не поменялись). Хоть у одного из
 * ростера пусто или другое — только личные, как раньше: иначе пустые
 * получили бы чужую норму. Ростер пуст или неизвестен — только личные.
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
    isPlannedFieldValue,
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
): value is number => isPlannedFieldValue(value) && isPlanUserId(userId);

/** Значение поля сотрудника по показателю; нет сотрудника или поля — null. */
const fieldValueOf = (
    byUser: ReadonlyMap<number, PlanUserTargetsDto>,
    userId: number,
    code: PlanIndicatorCode,
): number | null =>
    byUser.get(userId)?.values.find(item => item.code === code)?.value ?? null;

/**
 * Показатели, по которым у ВСЕХ сотрудников ростера одно и то же
 * переносимое значение поля, → это значение. Ростер пуст — пусто; хоть у
 * одного пусто, ноль или другое — показателя нет. Порядок — как в полях.
 */
export function legacyCommonValues(
    users: readonly PlanUserTargetsDto[],
    roster: readonly number[],
): Map<PlanIndicatorCode, number> {
    const common = new Map<PlanIndicatorCode, number>();
    const [first] = roster;
    if (first === undefined) return common;
    const byUser = new Map(users.map(user => [user.userId, user]));
    const codes = new Set(users.flatMap(user => user.values.map(v => v.code)));
    for (const code of codes) {
        const value = fieldValueOf(byUser, first, code);
        if (!isTransferable(first, value)) continue;
        const same = roster.every(
            userId =>
                isPlanUserId(userId) &&
                fieldValueOf(byUser, userId, code) === value,
        );
        if (same) common.set(code, value);
    }
    return common;
}

/** Норма переноса «действует всегда» — месячная ставка прежнего счёта. */
const legacyDraft = (
    userId: number | null,
    code: PlanIndicatorCode,
    value: number,
    config: PlanPeriodConfig,
    createdBy: number | null,
): PlanNormDraft => ({
    userId,
    code,
    unit: PLAN_NORM_PERIOD_UNIT.month,
    value: legacyMonthlyRate(value, config, code),
    validFrom: PLAN_NORMS_BEGINNING,
    createdBy,
});

/**
 * Значения полей → нормы первого переноса. Пустое, не число или ≤ 0 —
 * плана не было, нормы нет; вне integer-поля — пропуск. `roster` —
 * активные сотрудники продаж: по показателю, где у всех них одно значение
 * (`legacyCommonValues`), — одна общая норма первой, а личная — только у
 * тех, у кого значение другое (они вне ростера). Без ростера — только
 * личные.
 */
export function legacyNormDrafts(
    users: readonly PlanUserTargetsDto[],
    config: PlanPeriodConfig,
    createdBy: number | null,
    roster: readonly number[] = [],
): PlanNormDraft[] {
    const common = legacyCommonValues(users, roster);
    const commonDrafts = [...common].map(([code, value]) =>
        legacyDraft(null, code, value, config, createdBy),
    );
    const personal = users.flatMap(user =>
        user.values.flatMap(item =>
            isTransferable(user.userId, item.value) &&
            common.get(item.code) !== item.value
                ? [
                      legacyDraft(
                          user.userId,
                          item.code,
                          item.value,
                          config,
                          createdBy,
                      ),
                  ]
                : [],
        ),
    );
    return [...commonDrafts, ...personal];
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
