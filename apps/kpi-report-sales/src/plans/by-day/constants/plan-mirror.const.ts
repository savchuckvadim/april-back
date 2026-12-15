/**
 * Задача зеркала планов в поля пользователя (очередь SALES_KPI_REPORT,
 * JobNames.SALES_KPI_PLAN_MIRROR, воркер — PlanMirrorProcessor в
 * kpi-report-sales). Вид задачи — в data.kind.
 */
import { createEnumObject } from '@lib/portal-lib/pbx-domain/field/type/pbx-field-type.util';
import type { PlanIndicatorCode } from '../../constants/plan-indicators.const';

/** Откуда задача: правка, смена месяца (крон), смена периода в конфиге. */
export const PLAN_MIRROR_JOB_KINDS = ['edit', 'month', 'config'] as const;
export type PlanMirrorJobKind = (typeof PLAN_MIRROR_JOB_KINDS)[number];
export const PLAN_MIRROR_JOB_KIND = Object.freeze(
    createEnumObject(PLAN_MIRROR_JOB_KINDS),
);

export interface PlanMirrorJob {
    domain: string;
    kind: PlanMirrorJobKind;
    /** Перечисленные сотрудники; null — ростер портала. */
    userIds: number[] | null;
    codes: PlanIndicatorCode[];
    /** Месяц YYYY-MM задачи смены месяца (отметка ставится после записи). */
    month?: string;
}

/** Префикс jobId задач зеркала. */
export const PLAN_MIRROR_JOB_ID_PREFIX = 'kpi-plan-mirror';

/** jobId задачи смены месяца: один на портал и месяц. */
export const planMirrorMonthJobId = (domain: string, month: string): string =>
    `${PLAN_MIRROR_JOB_ID_PREFIX}:${PLAN_MIRROR_JOB_KIND.month}:${domain}:${month}`;
