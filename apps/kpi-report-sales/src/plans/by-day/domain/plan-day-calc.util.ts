/**
 * Расчёт плана по дням — ОДНА формула на всё приложение (отчёт, дайджест,
 * AI-аналитика, отчёт собственнику, зеркало в поля пользователя).
 *
 * План показателя у сотрудника на день `d`:
 *  1. есть правка на `d` — она (важнее нормы, графика и доли дня);
 *  2. иначе норма на `d`: из последних версий (`valid_from ≤ d`) личной и
 *     «для всех» — начавшая действовать позже, при одной дате — личная;
 *     нормы нет — плана на день нет;
 *  3. нерабочий день (график портала и переносы РФ) — 0; рабочий — значение нормы,
 *     делённое на рабочие дни её периода (день — как есть, неделя пн–вс,
 *     календарный месяц, квартал, год);
 *  4. × доля дня сотрудника (нет строки — 1); показатели «не зависят от
 *     отсутствий» (каталог: absenceIndependent) долю не учитывают.
 *
 * План периода = сумма планов дней. Чтобы сумма полного месяца без
 * отсутствий совпадала с нормой месяца без хвостов плавающей точки, дни
 * одной нормы и одного её периода складываются долями: значение × Σ долей
 * ÷ рабочих дней. Хранится без округления; шум срезается на 6-м знаке,
 * округление — при показе. Чистые функции.
 */
import { enumerateIsoDays } from '@lib/kpi-day-store';
import {
    findPlanIndicator,
    type PlanIndicatorCode,
} from '../../constants/plan-indicators.const';
import {
    PLAN_DAY_FULL_SHARE,
    PLAN_NORM_PERIOD_UNIT,
    PLAN_RESULT_PRECISION,
} from '../constants/plan-days.const';
import {
    planNormPeriodOf,
    PlanWorkingDaysCounter,
    type PlanWorkCalendar,
} from './plan-calendar.util';
import { normTimeline, pickNorm } from './plan-norm-select.util';
import type {
    PlanCodeValue,
    PlanDayValue,
    PlanPeriodData,
    PlanPeriodQuery,
    PlanPeriodResult,
} from './plan-days.types';

export interface PlanCalcInput extends PlanPeriodQuery {
    data: PlanPeriodData;
    calendar: PlanWorkCalendar;
}

/** Срез шума плавающей точки (не округление для показа). */
export const roundPlanValue = (value: number): number =>
    Math.round(value * PLAN_RESULT_PRECISION) / PLAN_RESULT_PRECISION;

/** Доли дней одной нормы в одном её периоде. */
interface NormGroup {
    value: number;
    divisor: number;
    shares: number;
}

const dayKey = (userId: number, day: string): string => `${userId}|${day}`;
const overrideKey = (
    userId: number,
    day: string,
    code: PlanIndicatorCode,
): string => `${userId}|${day}|${code}`;

/** Индексы долей дня и правок периода. */
interface PlanIndexes {
    shares: Map<string, number>;
    overrides: Map<string, number>;
}

function indexesOf(data: PlanPeriodData): PlanIndexes {
    return {
        shares: new Map(
            data.days.map(row => [dayKey(row.userId, row.day), row.share]),
        ),
        overrides: new Map(
            data.overrides.map(row => [
                overrideKey(row.userId, row.day, row.code),
                row.value,
            ]),
        ),
    };
}

/** План одного показателя сотрудника за дни периода. */
function calcCode(
    input: PlanCalcInput,
    days: readonly string[],
    indexes: PlanIndexes,
    counter: PlanWorkingDaysCounter,
    userId: number,
    code: PlanIndicatorCode,
): PlanCodeValue {
    const timeline = normTimeline(input.data.norms, userId, code);
    const ignoreShare = findPlanIndicator(code)?.absenceIndependent === true;
    const groups = new Map<string, NormGroup>();
    const perDay: PlanDayValue[] = [];
    let direct = 0;
    let hasPlan = false;

    for (const day of days) {
        const override = indexes.overrides.get(overrideKey(userId, day, code));
        if (override !== undefined) {
            hasPlan = true;
            direct += override;
            perDay.push({ day, plan: roundPlanValue(override) });
            continue;
        }
        const norm = pickNorm(timeline, day);
        if (!norm) {
            perDay.push({ day, plan: null });
            continue;
        }
        hasPlan = true;
        if (!counter.isWorking(day)) {
            perDay.push({ day, plan: 0 });
            continue;
        }
        const share = ignoreShare
            ? PLAN_DAY_FULL_SHARE
            : (indexes.shares.get(dayKey(userId, day)) ?? PLAN_DAY_FULL_SHARE);
        const period = planNormPeriodOf(norm.unit, day);
        // Рабочий день лежит в своём периоде — делитель не меньше 1.
        const divisor =
            norm.unit === PLAN_NORM_PERIOD_UNIT.day ? 1 : counter.count(period);
        const groupKey = `${norm.id}|${period.key}`;
        const group = groups.get(groupKey) ?? {
            value: norm.value,
            divisor,
            shares: 0,
        };
        group.shares += share;
        groups.set(groupKey, group);
        perDay.push({
            day,
            plan: roundPlanValue((norm.value * share) / divisor),
        });
    }

    let total = direct;
    for (const group of groups.values()) {
        total += (group.value * group.shares) / group.divisor;
    }
    return {
        code,
        plan: hasPlan ? roundPlanValue(total) : null,
        ...(input.byDay ? { days: perDay } : {}),
    };
}

/** Планы сотрудников × показателей за период (включительно). */
export function calcPlanPeriod(input: PlanCalcInput): PlanPeriodResult {
    const days = enumerateIsoDays(input.from, input.to);
    const indexes = indexesOf(input.data);
    const counter = new PlanWorkingDaysCounter(input.calendar);
    const userIds = [...new Set(input.userIds)];
    const codes = [...new Set(input.codes)];
    return {
        from: input.from,
        to: input.to,
        users: userIds.map(userId => ({
            userId,
            values: codes.map(code =>
                calcCode(input, days, indexes, counter, userId, code),
            ),
        })),
    };
}
