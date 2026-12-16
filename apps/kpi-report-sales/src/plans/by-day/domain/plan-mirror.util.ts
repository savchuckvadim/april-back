/**
 * Что зеркало пишет в поля пользователя `UF_USR_A_SALES_PLAN_*`: план ПО
 * НОРМАМ (без долей дня и правок числа) на ТЕКУЩИЙ период задания плана
 * показателя из конфига — месяц, квартал или год целиком, сумма планов
 * дней, округлённая до целого один раз в конце (квартальная норма 100 при
 * квартале — ровно 100, месячная 30 при квартале — 90). Только активным
 * сотрудникам, только показатели с нормой и только там, где поле
 * отличается; пусто и 0 в поле — одно и то же. Значение больше потолка
 * integer-поля (2³¹ − 1) не пишется и не отдаётся старому окну — его
 * вызывающий сообщает тревогой (`mirrorOverflows`). Чистые функции.
 */
import type {
    PlanIndicatorCode,
    PlanIndicatorSetting,
    PlanPeriodType,
} from '../../constants/plan-indicators.const';
import type {
    PlanTargetSaveItemDto,
    PlanUserTargetsDto,
} from '../../dto/plan-targets.dto';
import {
    isPlanFieldValue,
    PLAN_PERIOD_TYPE_NORM_UNIT,
} from '../constants/plan-days.const';
import { planNormPeriodOf } from './plan-calendar.util';
import type { PlanPeriodResult } from './plan-days.types';
import { periodTypeOf, type PlanPeriodConfig } from './plan-legacy.util';

/** Поля сотрудника, прочитанные перед записью. */
export interface PlanMirrorFields {
    userId: number;
    active: boolean;
    values: readonly { code: string; value: number | null }[];
}

/** Текущий период задания плана и его показатели. */
export interface PlanMirrorPeriod {
    periodType: PlanPeriodType;
    from: string;
    to: string;
    codes: PlanIndicatorCode[];
}

/** Значение поля из плана по нормам: сотрудник × показатель → целое. */
export interface PlanFieldValue {
    userId: number;
    code: PlanIndicatorCode;
    value: number;
}

/**
 * Показатели по периоду задания плана → границы текущего периода портала
 * (день `today` — местный «сегодня»). Порядок — как у показателей.
 */
export function mirrorPeriods(
    config: PlanPeriodConfig,
    codes: readonly PlanIndicatorCode[],
    today: string,
): PlanMirrorPeriod[] {
    const byType = new Map<PlanPeriodType, PlanIndicatorCode[]>();
    for (const code of codes) {
        const periodType = periodTypeOf(config, code);
        byType.set(periodType, [...(byType.get(periodType) ?? []), code]);
    }
    return [...byType].map(([periodType, ofType]) => {
        const { from, to } = planNormPeriodOf(
            PLAN_PERIOD_TYPE_NORM_UNIT[periodType],
            today,
        );
        return { periodType, from, to, codes: ofType };
    });
}

/** Поле и новое значение совпадают: пусто и 0 — одно и то же. */
export const sameFieldValue = (current: number | null, next: number): boolean =>
    (current ?? 0) === next;

/**
 * Значение поля из плана периода по нормам: целое, округление один раз в
 * конце; нормы нет — null (поле не трогается).
 */
export const mirrorFieldValue = (plan: number | null): number | null =>
    plan === null ? null : Math.round(plan);

/** Все значения полей из планов по нормам; нормы нет — пропуск. */
function fieldValuesOf(plans: readonly PlanPeriodResult[]): PlanFieldValue[] {
    return plans.flatMap(result =>
        result.users.flatMap(user =>
            user.values.flatMap(item => {
                const value = mirrorFieldValue(item.plan);
                return value === null
                    ? []
                    : [{ userId: user.userId, code: item.code, value }];
            }),
        ),
    );
}

/** Активные сотрудники среди прочитанных полей. */
const activeFields = (
    fields: readonly PlanMirrorFields[],
): Map<number, PlanMirrorFields> =>
    new Map(
        fields.filter(user => user.active).map(user => [user.userId, user]),
    );

/**
 * Отличия для записи: план периода по нормам → целое число; уволенный или
 * не найденный в Битриксе — не трогать; нормы нет (план null) — не
 * трогать; больше потолка integer-поля — не писать (`mirrorOverflows`);
 * совпадает с полем — не писать.
 */
export function mirrorWrites(
    plans: readonly PlanPeriodResult[],
    fields: readonly PlanMirrorFields[],
): PlanTargetSaveItemDto[] {
    const byUser = activeFields(fields);
    return fieldValuesOf(plans).flatMap(item => {
        const current = byUser.get(item.userId);
        if (!current || !isPlanFieldValue(item.value)) return [];
        const now =
            current.values.find(field => field.code === item.code)?.value ??
            null;
        return sameFieldValue(now, item.value) ? [] : [item];
    });
}

/**
 * Значения больше потолка integer-поля (2³¹ − 1): в поле не пишутся, в
 * старое окно не отдаются. С прочитанными полями — только активным
 * сотрудникам (как запись зеркала); без них — все.
 */
export function mirrorOverflows(
    plans: readonly PlanPeriodResult[],
    fields?: readonly PlanMirrorFields[],
): PlanFieldValue[] {
    const byUser = fields ? activeFields(fields) : null;
    return fieldValuesOf(plans).filter(
        item =>
            !isPlanFieldValue(item.value) &&
            (byUser === null || byUser.has(item.userId)),
    );
}

/**
 * Планы сотрудников для старого окна (`targets/get`) при включённой
 * настройке: то же число, что зеркало пишет в поле (план текущего периода
 * задания плана по нормам, целым), по всем показателям каталога; нормы
 * нет или значение больше потолка поля — null. Порядок сотрудников — как
 * в запросе, без повторов.
 */
export function normTargetsOf(
    userIds: readonly number[],
    codes: readonly PlanIndicatorCode[],
    plans: readonly PlanPeriodResult[],
): PlanUserTargetsDto[] {
    const values = new Map<string, number>();
    for (const item of fieldValuesOf(plans)) {
        if (isPlanFieldValue(item.value)) {
            values.set(`${item.userId}|${item.code}`, item.value);
        }
    }
    return [...new Set(userIds)].map(userId => ({
        userId,
        values: codes.map(code => ({
            code,
            value: values.get(`${userId}|${code}`) ?? null,
        })),
    }));
}

/**
 * Показатели, у которых в конфиге сменился период задания плана: значение
 * поля зависит от периода (план месяца, квартала или года) — зеркало их
 * переписывает.
 */
export function changedPeriodCodes(
    before: readonly Pick<PlanIndicatorSetting, 'code' | 'periodType'>[],
    after: readonly Pick<PlanIndicatorSetting, 'code' | 'periodType'>[],
): PlanIndicatorSetting['code'][] {
    return after
        .filter(
            item =>
                periodTypeOf(before, item.code) !==
                periodTypeOf(after, item.code),
        )
        .map(item => item.code);
}
