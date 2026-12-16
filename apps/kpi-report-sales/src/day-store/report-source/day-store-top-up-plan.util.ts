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
    /**
     * Удачная дочитка 5–15 минут назад (или не старше 15 минут, но после
     * неё неудача любой давности) — верим сразу, дочитка — в фоне.
     */
    trustAndRefresh: 'trust-and-refresh',
    /** Свежей удачной нет — ждём дочитку (сегодня 20 с, закрытый период 90 с). */
    wait: 'wait',
    /**
     * Удачной не старше 15 минут нет, последняя попытка неудачна и была
     * меньше 5 минут назад — не верим.
     */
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

/** Удачная дочитка за сегодня была и не старше 15 минут. */
const freshSuccess = (success: Date | null, now: Date): success is Date =>
    success !== null &&
    now.getTime() - success.getTime() <= DAY_STORE_REPORT_FRESH_TOP_UP_MS;

/**
 * Удачная дочитка за сегодня не старше 15 минут — верим сразу при любой
 * давности неудачи после неё (решение 16.12: неудача не отправляет отчёт
 * в Битрикс); дочитка в фоне, если удачная старше 5 минут или после неё
 * была неудача. Свежей удачной нет: неудача меньше 5 минут назад — сразу
 * из Битрикса, иначе — ждём дочитку.
 */
export function topUpPlan(
    attempts: DayStoreTopUpAttempts,
    now: Date,
): DayStoreTopUpPlan {
    const { success } = attempts;
    const failed = lastAttemptFailed(attempts);
    if (freshSuccess(success, now)) {
        return !failed && isTodayThrottled(success, now)
            ? DAY_STORE_TOP_UP_PLAN.trust
            : DAY_STORE_TOP_UP_PLAN.trustAndRefresh;
    }
    return failed && isTodayThrottled(attempts.failure, now)
        ? DAY_STORE_TOP_UP_PLAN.failed
        : DAY_STORE_TOP_UP_PLAN.wait;
}
