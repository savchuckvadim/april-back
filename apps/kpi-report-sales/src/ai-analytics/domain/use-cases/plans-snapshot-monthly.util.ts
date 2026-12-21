/**
 * Санити «план = пожелание» и планы по дням (kpi-sales report_plans_by_day):
 * снимок, снятый при включённых планах по дням, несёт МЕСЯЧНЫЕ планы
 * (`targetsMonthly`), а старые снимки — значения полей «План: …» на период
 * задания плана (месяц, квартал, год). Чтобы не сравнивать месячные продажи
 * с квартальным планом, при месячных целях старые приводятся к месячной
 * ставке прежнего счёта (÷ 1 / 3 / 12). Выключено — всё как раньше.
 * Чистые функции.
 */
import { planMonthlyRate, type PlanPeriodType } from '../../../plans';

/** Снимок с месячными целями (планы по дням). */
export function isMonthlyPlanSnapshot(payload: unknown): boolean {
    return (
        payload !== null &&
        typeof payload === 'object' &&
        (payload as { targetsMonthly?: unknown }).targetsMonthly === true
    );
}

/**
 * Цель старого снимка в масштабе текущего: текущий месячный, а снимок —
 * нет → месячная ставка по периоду задания плана; иначе как есть.
 */
export function comparablePlanTarget(
    value: number | null,
    recordMonthly: boolean,
    currentMonthly: boolean,
    periodType: PlanPeriodType,
): number | null {
    if (value === null || !currentMonthly || recordMonthly) return value;
    return planMonthlyRate(value, periodType);
}
