/**
 * Что делать отчёту с дочиткой перед счётом из хранилища — по строкам
 * состояния дочитки за сегодня (момент последней удачной и последней
 * неудачной попытки). Отчёт не стоит за долгой дочиткой: свежей удачной
 * хватает. Чистые функции.
 */
import { DAY_STORE_REPORT_FRESH_TOP_UP_MS } from '../constants/day-store.const';
import { isTodayThrottled } from '../lib/day-store-clock.util';

/** Решение отчёта о дочитке. */
export const DAY_STORE_TOP_UP_PLAN = {
    /** Удачная дочитка не старше 5 минут — верим, дочитка не нужна. */
    trust: 'trust',
    /** Удачная дочитка 5–15 минут назад — верим сразу, дочитка — в фоне. */
    trustAndRefresh: 'trust-and-refresh',
    /** Свежей удачной нет — ждём дочитку не дольше 20 с. */
    wait: 'wait',
    /** Последняя попытка неудачна и была меньше 5 минут назад — не верим. */
    failed: 'failed',
} as const;
export type DayStoreTopUpPlan =
    (typeof DAY_STORE_TOP_UP_PLAN)[keyof typeof DAY_STORE_TOP_UP_PLAN];

/** Моменты попыток дочитки за сегодня: удачной и неудачной (нет — null). */
export interface DayStoreTopUpAttempts {
    success: Date | null;
    failure: Date | null;
}

/** Последняя попытка за сегодня неудачна (новее удачной или удачной нет). */
export function lastAttemptFailed(attempts: DayStoreTopUpAttempts): boolean {
    const { success, failure } = attempts;
    return (
        failure !== null &&
        (success === null || failure.getTime() > success.getTime())
    );
}

/**
 * Неудача последней попытки — без свежей удачной верить нельзя: недавняя
 * (меньше 5 минут) — сразу из Битрикса, давняя — новая дочитка с
 * ожиданием. Удачная не старше 15 минут — верим (старше 5 — и дочитка в
 * фоне). Иначе — ждём дочитку.
 */
export function topUpPlan(
    attempts: DayStoreTopUpAttempts,
    now: Date,
): DayStoreTopUpPlan {
    if (lastAttemptFailed(attempts)) {
        return isTodayThrottled(attempts.failure, now)
            ? DAY_STORE_TOP_UP_PLAN.failed
            : DAY_STORE_TOP_UP_PLAN.wait;
    }
    const { success } = attempts;
    if (
        success === null ||
        now.getTime() - success.getTime() > DAY_STORE_REPORT_FRESH_TOP_UP_MS
    ) {
        return DAY_STORE_TOP_UP_PLAN.wait;
    }
    return isTodayThrottled(success, now)
        ? DAY_STORE_TOP_UP_PLAN.trust
        : DAY_STORE_TOP_UP_PLAN.trustAndRefresh;
}
