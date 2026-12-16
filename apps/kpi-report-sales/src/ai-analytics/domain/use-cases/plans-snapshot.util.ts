/**
 * Чистая часть снимка планов руководителя: разбор нагрузки снапшотов,
 * окно месяцев фактов, санити «план = пожелание», цели загрузчика →
 * запись снимка. Вынесено из use-case (предел 300 строк).
 */
import type { ManagerPlanTarget } from '@lib/sales-ai-analytics';
import { previousMonthKey } from '../../constants/ai-snapshot.const';
import {
    AI_PLANS_WISH,
    AI_PLANS_WISH_REASONS,
} from '../../constants/ai-passport.const';
import type { AiPlanManagerTargets } from '../loaders/plans.types';

/** Месяц менеджера в окне санити: план месяца и факт продаж. */
export interface PlanCheckRow {
    managerId: string;
    monthKey: string;
    /** Факт продаж месяца. */
    sales: number;
    /** План месяца; null — плана не было (месяц в санити не участвует). */
    target: number | null;
}

/** Итог санити цели: доля выполняющих и флаг «пожелание». */
export interface PlanWishResult {
    achieversShare: number | null;
    factManagers: number;
    planIsWish: boolean;
    reason: string | null;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
    value !== null && typeof value === 'object'
        ? (value as Record<string, unknown>)
        : null;

/** Факт продаж менеджер-месяца из нагрузки снапшота; чужая форма → null. */
export function monthSalesOf(payload: unknown): number | null {
    const finance = asRecord(asRecord(payload)?.finance);
    const sales = finance?.salesCount;

    return typeof sales === 'number' && Number.isFinite(sales) ? sales : null;
}

/** Цели менеджеров из нагрузки прошлого снимка планов. */
export function planTargetsOf(payload: unknown): ManagerPlanTarget[] {
    const managers = asRecord(payload)?.managers;
    if (!Array.isArray(managers)) return [];

    return managers.flatMap((item: unknown) => {
        const row = asRecord(item);
        return row && typeof row.managerId === 'string'
            ? [row as unknown as ManagerPlanTarget]
            : [];
    });
}

/** Ключи трёх месяцев, предшествующих месяцу снимка. */
export function factMonthKeys(monthKey: string, count: number): string[] {
    const keys: string[] = [];
    let cursor = monthKey;
    for (let index = 0; index < count; index += 1) {
        cursor = previousMonthKey(`${cursor}-01`);
        keys.push(cursor);
    }

    return keys.reverse();
}

/**
 * Доля выполняющих план: менеджер засчитан, если закрыл план не меньше чем
 * в половине своих месяцев окна. Меньше трёх менеджеров с планом и фактом —
 * доля не считается: на двух наблюдениях «треть» ничего не значит.
 */
export function planWish(rows: readonly PlanCheckRow[]): PlanWishResult {
    const byManager = new Map<string, { months: number; achieved: number }>();
    for (const row of rows) {
        if (row.target === null || row.target <= 0) continue;
        const stat = byManager.get(row.managerId) ?? { months: 0, achieved: 0 };
        stat.months += 1;
        if (row.sales >= row.target) stat.achieved += 1;
        byManager.set(row.managerId, stat);
    }
    const managers = [...byManager.values()];
    if (managers.length < AI_PLANS_WISH.minManagers) {
        return {
            achieversShare: null,
            factManagers: managers.length,
            planIsWish: false,
            reason: rows.length
                ? AI_PLANS_WISH_REASONS.noTargets
                : AI_PLANS_WISH_REASONS.noFacts,
        };
    }
    const achievers = managers.filter(
        stat => stat.achieved / stat.months >= AI_PLANS_WISH.monthsShare,
    ).length;
    const achieversShare = achievers / managers.length;

    return {
        achieversShare,
        factManagers: managers.length,
        planIsWish: achieversShare < AI_PLANS_WISH.share,
        reason: null,
    };
}

/** Цели загрузчика → запись снимка (каталог показателей целиком). */
export function toPlanTarget(row: AiPlanManagerTargets): ManagerPlanTarget {
    return {
        managerId: String(row.managerId),
        sales: row.sales,
        calls: row.calls,
        presentations: row.presentations,
        targets: { ...row.targets },
    };
}
