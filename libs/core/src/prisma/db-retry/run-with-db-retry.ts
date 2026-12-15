import { dbRetryDelayMs } from './db-retry-delay';
import { DbRetryEvents } from './db-retry-events';
import { classifyDbFailure, DB_FAILURE, DbFailure } from './db-failure.util';
import { DbOutageGate } from './db-outage-gate';
import { DbOutageWindow } from './db-outage-window';

export interface DbRetryDeps {
    window: DbOutageWindow;
    gate: DbOutageGate;
    maxWaitMs: number;
    now: () => number;
    sleep: (ms: number) => Promise<void>;
    /** Число от 0 до 1 — разброс паузы */
    random: () => number;
    events: DbRetryEvents;
}

/** Как вести себя с конкретным обращением к базе. */
export interface DbRetryRule {
    /** Можно ли повторить обращение после ошибки такого вида */
    canRetry: (failure: DbFailure) => boolean;
    /** Пока идёт сбой, попытку не делать — сначала дождаться базы (записи) */
    holdDuringOutage?: boolean;
}

/**
 * Выполнить обращение к базе, пережидая обрыв связи.
 *
 * rule.canRetry решает по виду ошибки, можно ли повторить именно это обращение
 * (запись при оборванном соединении — нельзя). Ждём не дольше maxWaitMs — ни от
 * начала сбоя, ни от начала самого обращения. Время вышло — исходная ошибка.
 */
export async function runWithDbRetry<T>(
    run: () => Promise<T>,
    rule: DbRetryRule,
    deps: DbRetryDeps,
): Promise<T> {
    const { window, maxWaitMs, events } = deps;
    const startedAt = deps.now();
    let waiting = false;

    if (rule.holdDuringOutage) await deps.gate.hold();

    for (let attempt = 0; ; attempt += 1) {
        try {
            const result = await run();
            const summary = window.noteSuccess(deps.now());
            if (summary) events.recovered(summary);
            return result;
        } catch (error) {
            const failure = classifyDbFailure(error);
            if (failure === DB_FAILURE.OTHER) throw error;

            const now = deps.now();
            const { waitUntil, opened } = window.noteFailure(now);
            if (opened) events.outageStarted(error);
            if (window.shouldReportExhausted(now)) events.exhausted(maxWaitMs);
            if (!rule.canRetry(failure)) throw error;

            const remaining = Math.min(waitUntil, startedAt + maxWaitMs) - now;
            if (remaining <= 0) throw error;
            if (!waiting) {
                waiting = true;
                window.noteWaiting();
            }
            await deps.sleep(
                Math.min(dbRetryDelayMs(attempt, deps.random()), remaining),
            );
        }
    }
}
