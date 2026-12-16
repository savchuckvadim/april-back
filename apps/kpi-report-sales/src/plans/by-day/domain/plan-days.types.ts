/**
 * Записи планов по дням в виде, удобном расчёту (без Prisma и Decimal):
 * нормы, дни сотрудников и правки на дату. Даты — `YYYY-MM-DD`.
 */
import type { PlanIndicatorCode } from '../../constants/plan-indicators.const';
import type { PlanNormPeriodUnit } from '../constants/plan-days.const';

/** Версия нормы (kpi_plan_norms). userId null — для всех сотрудников. */
export interface PlanNormRecord {
    id: string;
    userId: number | null;
    code: PlanIndicatorCode;
    unit: PlanNormPeriodUnit;
    value: number;
    validFrom: string;
    /** Момент создания (мс) — порядок версий с одной датой начала. */
    createdAt: number;
    createdBy: number | null;
}

/** День сотрудника (kpi_plan_days): доля дня и причина. */
export interface PlanDayRecord {
    userId: number;
    day: string;
    share: number;
    reason: string | null;
    comment: string | null;
    updatedBy: number | null;
    updatedAt: string | null;
}

/** Правка числа одного показателя на дату (kpi_plan_overrides). */
export interface PlanOverrideRecord {
    userId: number;
    day: string;
    code: PlanIndicatorCode;
    value: number;
    comment: string | null;
    updatedBy: number | null;
    updatedAt: string | null;
}

/** Всё, что расчёту нужно из базы за период. */
export interface PlanPeriodData {
    norms: PlanNormRecord[];
    days: PlanDayRecord[];
    overrides: PlanOverrideRecord[];
}

/** Запрос плана: сотрудники, период (включительно), показатели. */
export interface PlanPeriodQuery {
    userIds: readonly number[];
    from: string;
    to: string;
    codes: readonly PlanIndicatorCode[];
    /** Отдать и план каждого дня. */
    byDay?: boolean;
}

/** План одного дня; null — на день нет ни нормы, ни правки. */
export interface PlanDayValue {
    day: string;
    plan: number | null;
}

/** План показателя сотрудника за период. */
export interface PlanCodeValue {
    code: PlanIndicatorCode;
    /** Сумма планов дней; null — ни на один день нет нормы или правки. */
    plan: number | null;
    days?: PlanDayValue[];
}

/** Планы сотрудника за период по показателям запроса. */
export interface PlanUserValues {
    userId: number;
    values: PlanCodeValue[];
}

/** Итог расчёта за период. */
export interface PlanPeriodResult {
    from: string;
    to: string;
    users: PlanUserValues[];
}
