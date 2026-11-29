import { shiftDate } from '../workdays.util';
import {
    latestClosedOwnerReportPeriod,
    ownerReportPeriodBounds,
    ownerReportPeriodKey,
    type OwnerReportPeriodBounds,
} from './owner-report.period';
import type { OwnerReportPeriodKind } from './owner-report.types';

/**
 * Предварительный отчёт: текущий (незакрытый) месяц, собранный с первого
 * числа по ВЧЕРА по часовому поясу портала. Сегодняшний день не входит —
 * разбор звонков идёт с задержкой. Квартал, полугодие, год и будущий месяц
 * предварительными не бывают. Все даты — YYYY-MM-DD в TZ портала; «сегодня»
 * приходит параметром, функции чистые.
 */

/** Период запроса: границы и признак «предварительный». */
export interface OwnerReportResolvedPeriod extends OwnerReportPeriodBounds {
    preliminary: boolean;
}

/** Предварительный период, доступный на сегодня: ключ месяца и дата «по». */
export interface OwnerReportPreliminaryPeriod {
    periodKey: string;
    to: string;
}

/** Почему период нельзя отдать. */
export const OWNER_REPORT_PERIOD_REFUSALS = {
    /** Ключ не соответствует виду периода. */
    invalidKey: 'invalid_key',
    /** Период не закончился и не может быть предварительным. */
    open: 'open',
    /** Сегодня первое число: в текущем месяце нет ни одного завершённого дня. */
    noCompletedDays: 'no_completed_days',
} as const;

export type OwnerReportPeriodRefusal =
    (typeof OWNER_REPORT_PERIOD_REFUSALS)[keyof typeof OWNER_REPORT_PERIOD_REFUSALS];

export type OwnerReportPeriodResolution =
    | { ok: true; period: OwnerReportResolvedPeriod }
    | { ok: false; reason: OwnerReportPeriodRefusal };

const closed = (
    bounds: OwnerReportPeriodBounds,
): OwnerReportPeriodResolution => ({
    ok: true,
    period: { ...bounds, preliminary: false },
});

const refused = (
    reason: OwnerReportPeriodRefusal,
): OwnerReportPeriodResolution => ({ ok: false, reason });

/**
 * Какой предварительный период доступен сегодня: текущий месяц по вчера.
 * Первого числа завершённых дней нет — null.
 */
export function preliminaryOwnerReportPeriod(
    today: string,
): OwnerReportPreliminaryPeriod | null {
    const periodKey = ownerReportPeriodKey('month', today);
    const month = ownerReportPeriodBounds('month', periodKey);
    if (!month || today <= month.from) return null;
    return { periodKey, to: shiftDate(today, -1) };
}

/**
 * Период запроса отчёта собственнику. Ключ не задан — последний закрытый.
 * Закрытый период — как есть. Текущий месяц — предварительный: от первого
 * числа по вчера. Остальное незакрытое — отказ `open`.
 */
export function resolveOwnerReportPeriod(
    kind: OwnerReportPeriodKind,
    periodKey: string | undefined,
    today: string,
): OwnerReportPeriodResolution {
    if (!periodKey) return closed(latestClosedOwnerReportPeriod(kind, today));
    const bounds = ownerReportPeriodBounds(kind, periodKey);
    if (!bounds) return refused(OWNER_REPORT_PERIOD_REFUSALS.invalidKey);
    if (bounds.to < today) return closed(bounds);
    if (kind !== 'month' || bounds.from > today) {
        return refused(OWNER_REPORT_PERIOD_REFUSALS.open);
    }
    const preliminary = preliminaryOwnerReportPeriod(today);
    if (!preliminary) {
        return refused(OWNER_REPORT_PERIOD_REFUSALS.noCompletedDays);
    }
    return {
        ok: true,
        period: { ...bounds, to: preliminary.to, preliminary: true },
    };
}
