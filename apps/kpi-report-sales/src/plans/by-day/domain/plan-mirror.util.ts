/**
 * Что зеркало пишет в поля пользователя `UF_USR_A_SALES_PLAN_*`: план ПО
 * НОРМАМ (без долей дня и правок числа) на ТЕКУЩИЙ период задания плана
 * показателя из конфига — месяц, квартал или год целиком, сумма планов
 * дней, округлённая до целого один раз в конце (квартальная норма 100 при
 * квартале — ровно 100, месячная 30 при квартале — 90). Только активным
 * сотрудникам, только показатели с нормой и только там, где поле
 * отличается; пусто и 0 в поле — одно и то же. Чистые функции.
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
import { PLAN_PERIOD_TYPE_NORM_UNIT } from '../constants/plan-days.const';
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

/**
 * Отличия для записи: план периода по нормам → целое число; уволенный или
 * не найденный в Битриксе — не трогать; нормы нет (план null) — не
 * трогать; совпадает с полем — не писать.
 */
export function mirrorWrites(
    plans: readonly PlanPeriodResult[],
    fields: readonly PlanMirrorFields[],
): PlanTargetSaveItemDto[] {
    const byUser = new Map(fields.map(user => [user.userId, user]));
    return plans.flatMap(result =>
        result.users.flatMap(user => {
            const current = byUser.get(user.userId);
            if (!current?.active) return [];
            return user.values.flatMap(item => {
                const value = mirrorFieldValue(item.plan);
                if (value === null) return [];
                const now =
                    current.values.find(field => field.code === item.code)
                        ?.value ?? null;
                return sameFieldValue(now, value)
                    ? []
                    : [{ userId: user.userId, code: item.code, value }];
            });
        }),
    );
}

/**
 * Планы сотрудников для старого окна (`targets/get`) при включённой
 * настройке: то же число, что зеркало пишет в поле (план текущего периода
 * задания плана по нормам, целым), по всем показателям каталога; нормы
 * нет — null. Порядок сотрудников — как в запросе, без повторов.
 */
export function normTargetsOf(
    userIds: readonly number[],
    codes: readonly PlanIndicatorCode[],
    plans: readonly PlanPeriodResult[],
): PlanUserTargetsDto[] {
    const values = new Map<string, number | null>();
    for (const result of plans) {
        for (const user of result.users) {
            for (const item of user.values) {
                values.set(
                    `${user.userId}|${item.code}`,
                    mirrorFieldValue(item.plan),
                );
            }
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
