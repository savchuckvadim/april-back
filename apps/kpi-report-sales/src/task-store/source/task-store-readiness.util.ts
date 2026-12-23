/**
 * Можно ли потребителю брать базу задач (чистые функции, время —
 * параметром): есть полная загрузка не старше 8 суток той же группы
 * обзвона, курсор дочитки не отстал, база свежая или дочитка на входе
 * удалась, а если не удалась — база не старше предела.
 */
import type { KpiTaskSyncState } from '@lib/kpi-task-store';
import { isDeltaCursorLost } from '../lib/task-store-plan.util';
import {
    KPI_TASK_STORE_FRESH_MS,
    KPI_TASK_STORE_FULL_TRUST_MS,
    KPI_TASK_STORE_STALE_FLOOR_MS,
    KPI_TASK_STORE_STALE_INTERVALS,
} from './task-store-source.const';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** Почему базе нельзя верить ещё до дочитки; можно — null. */
export function storeReadinessProblem(
    sync: KpiTaskSyncState | null,
    groupId: number,
    now: Date,
): string | null {
    if (!sync) return 'задачи портала в базу ещё не загружались';
    if (!sync.fullLoadedAt) return 'полной загрузки задач ещё не было';
    const age = now.getTime() - sync.fullLoadedAt.getTime();
    if (age > KPI_TASK_STORE_FULL_TRUST_MS) {
        return `полная перечитка задач была ${Math.floor(age / DAY_MS)} сут. назад (верим не дольше ${KPI_TASK_STORE_FULL_TRUST_MS / DAY_MS} сут.)`;
    }
    if (sync.groupId !== groupId) {
        return `в базе задачи другой группы обзвона (${sync.groupId ?? '—'}, сейчас ${groupId}) — ждём полную перечитку`;
    }
    if (isDeltaCursorLost(sync)) {
        // Дочитка упёрлась в предохранитель: изменений больше, чем она берёт,
        // повтор упрётся снова — сразу прежний путь, без дочитки на входе.
        return 'дочитка задач упёрлась в предохранитель страниц — до ночной полной перечитки считаем из Битрикса';
    }
    return null;
}

/**
 * На какой момент база свежая — delta_at: конец последней удачной дочитки,
 * после полной перечитки — её НАЧАЛО (не конец: ранние id прочитаны в
 * начале прохода, их правки за время прохода подберёт дочитка).
 */
export function storeFreshAt(sync: KpiTaskSyncState): Date | null {
    return sync.deltaAt;
}

/** Поздний из двух моментов (пустые не в счёт). */
export function latestOf(a: Date | null, b: Date | null): Date | null {
    if (!a) return b;
    if (!b) return a;
    return a.getTime() >= b.getTime() ? a : b;
}

/** База старше 2 минут (или свежесть неизвестна) — нужна дочитка на входе. */
export const isStoreStale = (freshAt: Date | null, now: Date): boolean =>
    !freshAt || now.getTime() - freshAt.getTime() > KPI_TASK_STORE_FRESH_MS;

/** Предел возраста базы без дочитки: max(2 × интервал, 30 минут). */
export const storeStaleLimitMs = (intervalMin: number): number =>
    Math.max(
        KPI_TASK_STORE_STALE_INTERVALS * intervalMin * MINUTE_MS,
        KPI_TASK_STORE_STALE_FLOOR_MS,
    );

/** База ещё годится без дочитки (не старше предела). */
export const isStoreUsable = (
    freshAt: Date | null,
    intervalMin: number,
    now: Date,
): boolean =>
    freshAt !== null &&
    now.getTime() - freshAt.getTime() <= storeStaleLimitMs(intervalMin);

/** «база на <момент>, N мин назад» — для строк журнала. */
export function storeAgeText(freshAt: Date | null, now: Date): string {
    if (!freshAt) return 'свежесть базы неизвестна';
    const minutes = Math.max(
        0,
        Math.round((now.getTime() - freshAt.getTime()) / MINUTE_MS),
    );
    return `база на ${freshAt.toISOString()} (${minutes} мин назад)`;
}
