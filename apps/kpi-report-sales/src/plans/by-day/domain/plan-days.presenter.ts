/**
 * Записи планов по дням → ответы ручек (нормы с состоянием, дни, правки,
 * календарь месяца). Чистые функции.
 */
import { enumerateIsoDays } from '@lib/kpi-day-store';
import { PLAN_INDICATORS } from '../../constants/plan-indicators.const';
import {
    PLAN_DAY_REASON_NAMES,
    PLAN_DAY_REASONS,
} from '../constants/plan-days.const';
import type {
    PlanCalendarResponseDto,
    PlanDayReasonOptionDto,
} from '../dto/plan-calendar.dto';
import type {
    PlanDayMarkDto,
    PlanOverrideDto,
} from '../dto/plan-day-marks.dto';
import type { PlanNormDto, PlanNormIndicatorDto } from '../dto/plan-norms.dto';
import { isPlanWorkingDay, type PlanWorkCalendar } from './plan-calendar.util';
import type {
    PlanDayRecord,
    PlanNormRecord,
    PlanOverrideRecord,
    PlanPeriodData,
    PlanPeriodResult,
} from './plan-days.types';
import type { PlanNormState } from './plan-norm-status.util';

export const toNormDto = (
    norm: PlanNormRecord,
    state: Readonly<PlanNormState>,
): PlanNormDto => ({
    id: norm.id,
    userId: norm.userId,
    code: norm.code,
    periodUnit: norm.unit,
    value: norm.value,
    validFrom: norm.validFrom,
    status: state.status,
    overriddenFrom: state.overriddenFrom,
    createdBy: norm.createdBy,
    createdAt:
        norm.createdAt > 0 ? new Date(norm.createdAt).toISOString() : null,
});

export const toDayMarkDto = (day: PlanDayRecord): PlanDayMarkDto => ({
    ...day,
});

export const toOverrideDto = (item: PlanOverrideRecord): PlanOverrideDto => ({
    ...item,
});

/** Каталог показателей для экрана норм. */
export const planNormCatalog = (): PlanNormIndicatorDto[] =>
    PLAN_INDICATORS.map(indicator => ({
        code: indicator.code,
        defaultName: indicator.defaultName,
        unit: indicator.unit,
        absenceIndependent: indicator.absenceIndependent === true,
    }));

/** Справочник причин отметки дня. */
export const planDayReasonOptions = (): PlanDayReasonOptionDto[] =>
    PLAN_DAY_REASONS.map(code => ({ code, name: PLAN_DAY_REASON_NAMES[code] }));

/** Календарь месяца «сотрудник × дни» из расчёта с исходными данными. */
export function buildPlanCalendar(
    month: string,
    from: string,
    to: string,
    detailed: {
        result: PlanPeriodResult;
        data: PlanPeriodData;
        calendar: PlanWorkCalendar;
    },
): PlanCalendarResponseDto {
    const days = enumerateIsoDays(from, to);
    const { result, data, calendar } = detailed;
    return {
        enabled: true,
        month,
        days: days.map(day => ({
            day,
            working: isPlanWorkingDay(calendar, day),
        })),
        users: result.users.map(user => ({
            userId: user.userId,
            marks: data.days
                .filter(row => row.userId === user.userId)
                .sort((a, b) => a.day.localeCompare(b.day))
                .map(toDayMarkDto),
            overrides: data.overrides
                .filter(row => row.userId === user.userId)
                .sort(
                    (a, b) =>
                        a.day.localeCompare(b.day) ||
                        a.code.localeCompare(b.code),
                )
                .map(toOverrideDto),
            plans: user.values.map(value => ({
                code: value.code,
                plan: value.plan,
                days: (value.days ?? []).map(item => item.plan),
            })),
        })),
        reasons: planDayReasonOptions(),
    };
}

/** Пустой ответ календаря при выключенной настройке. */
export const disabledPlanCalendar = (
    month: string,
): PlanCalendarResponseDto => ({
    enabled: false,
    month,
    days: [],
    users: [],
    reasons: planDayReasonOptions(),
});
