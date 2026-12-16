/**
 * Строки Prisma планов по дням → записи расчёта: Decimal → число, DATE →
 * `YYYY-MM-DD`, коды — только известные каталогу и справочнику сроков
 * (чужая строка в базе не ломает расчёт, а отбрасывается). Чистые функции.
 */
import type {
    KpiPlanDay,
    KpiPlanNorm,
    KpiPlanOverride,
} from 'generated/prisma';
import { randomUUID } from 'crypto';
import {
    dbToIsoDay,
    isoDayToDb,
} from '@lib/kpi-day-store/lib/kpi-db-date.util';
import {
    findPlanIndicator,
    type PlanIndicatorCode,
} from '../../constants/plan-indicators.const';
import { isPlanNormPeriodUnit } from '../constants/plan-days.const';
import type {
    PlanDayRecord,
    PlanNormRecord,
    PlanOverrideRecord,
} from '../domain/plan-days.types';
import type { PlanNormDraft } from '../domain/plan-legacy.util';

const codeOf = (raw: string): PlanIndicatorCode | null =>
    findPlanIndicator(raw)?.code ?? null;

const isoOrNull = (value: Date | null): string | null =>
    value ? value.toISOString() : null;

export function toNormRecord(row: KpiPlanNorm): PlanNormRecord | null {
    const code = codeOf(row.indicatorCode);
    if (!code || !isPlanNormPeriodUnit(row.periodUnit)) return null;
    return {
        id: row.id,
        userId: row.userId,
        code,
        unit: row.periodUnit,
        value: row.value.toNumber(),
        validFrom: dbToIsoDay(row.validFrom),
        createdAt: row.createdAt?.getTime() ?? 0,
        createdBy: row.createdBy,
    };
}

export function toDayRecord(row: KpiPlanDay): PlanDayRecord {
    return {
        userId: row.userId,
        day: dbToIsoDay(row.day),
        share: row.share.toNumber(),
        reason: row.reason,
        comment: row.comment,
        updatedBy: row.updatedBy,
        updatedAt: isoOrNull(row.updatedAt),
    };
}

export function toOverrideRecord(
    row: KpiPlanOverride,
): PlanOverrideRecord | null {
    const code = codeOf(row.indicatorCode);
    if (!code) return null;
    return {
        userId: row.userId,
        day: dbToIsoDay(row.day),
        code,
        value: row.value.toNumber(),
        comment: row.comment,
        updatedBy: row.updatedBy,
        updatedAt: isoOrNull(row.updatedAt),
    };
}

/** Отбрасывает null-записи (чужие коды) с сохранением типа. */
export const present = <T>(items: readonly (T | null)[]): T[] =>
    items.filter((item): item is T => item !== null);

/**
 * Черновик нормы → строка kpi_plan_norms. Момент создания — из черновика
 * (норма из журнала — момент сохранения), иначе — момент записи.
 */
export function toNormCreateData(
    portalId: bigint,
    draft: PlanNormDraft,
    now: Date,
) {
    const createdAt =
        draft.createdAt === undefined ? now : new Date(draft.createdAt);
    return {
        id: randomUUID(),
        portalId,
        userId: draft.userId,
        indicatorCode: draft.code,
        periodUnit: draft.unit,
        value: draft.value,
        validFrom: isoDayToDb(draft.validFrom),
        createdBy: draft.createdBy,
        createdAt,
        updatedAt: now,
    };
}
