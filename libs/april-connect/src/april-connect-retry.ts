/**
 * Повторы запросов к внешнему сервису: короткие, с общим бюджетом времени.
 * Время, паузы и случайность инжектируются (RetryRuntime), тесты идут без задержек.
 */

export interface RetryRuntime {
    sleep(ms: number): Promise<void>;
    now(): number;
    /** Число в [0, 1). */
    random(): number;
}

export const DEFAULT_RETRY_RUNTIME: RetryRuntime = {
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    now: () => Date.now(),
    random: () => Math.random(),
};

export interface RetryPolicy {
    /** Всего попыток (первая + повторы). */
    maxAttempts: number;
    /** Базовые паузы перед 2-й, 3-й… попыткой, мс. */
    backoffMs: readonly number[];
    /** Дольше этого Retry-After не ждём, мс. */
    retryAfterCapMs: number;
    /** Таймаут одной попытки, мс. */
    attemptTimeoutMs: number;
    /** Общий бюджет на запрос, мс. */
    budgetMs: number;
    /** Меньше этого остатка бюджета (после паузы) новую попытку не начинаем, мс. */
    minAttemptMs: number;
}

export interface RetryDecision {
    retryable: boolean;
    /** Короткая причина для лога: класс ошибки или статус; без данных запроса. */
    reason: string;
    retryAfterMs?: number;
}

export interface RetryOptions<T> {
    policy: RetryPolicy;
    runtime: RetryRuntime;
    /** Одна попытка; получает свой таймаут, мс. */
    run(timeoutMs: number): Promise<T>;
    classify(error: unknown): RetryDecision;
    onRetry(attempt: number, reason: string): void;
}

/** Retry-After в секундах (дата HTTP не поддерживается); мусор даёт undefined. */
export function parseRetryAfterMs(header: unknown): number | undefined {
    const raw: unknown = Array.isArray(header) ? header[0] : header;
    const text =
        typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '';
    if (!/^\d+(\.\d+)?$/.test(text.trim())) return undefined;
    return Math.round(Number(text) * 1000);
}

function pause(
    policy: RetryPolicy,
    runtime: RetryRuntime,
    failedAttempt: number,
    retryAfterMs: number | undefined,
): number {
    if (retryAfterMs !== undefined) {
        return Math.min(retryAfterMs, policy.retryAfterCapMs);
    }
    const base =
        policy.backoffMs[failedAttempt - 1] ??
        policy.backoffMs[policy.backoffMs.length - 1] ??
        0;
    // разброс ±20%, чтобы повторы разных запросов не шли синхронно
    return Math.round(base * (0.8 + runtime.random() * 0.4));
}

/**
 * Выполняет попытки, пока ошибка повторяема, попытки и бюджет не кончились.
 * Итоговая ошибка последней попытки пробрасывается как есть.
 */
export async function runWithRetry<T>(options: RetryOptions<T>): Promise<T> {
    const { policy, runtime } = options;
    const started = runtime.now();
    for (let attempt = 1; ; attempt += 1) {
        const left = policy.budgetMs - (runtime.now() - started);
        try {
            return await options.run(
                Math.max(1, Math.min(policy.attemptTimeoutMs, left)),
            );
        } catch (error) {
            const decision = options.classify(error);
            if (!decision.retryable || attempt >= policy.maxAttempts) {
                throw error;
            }
            const delay = pause(
                policy,
                runtime,
                attempt,
                decision.retryAfterMs,
            );
            const afterPause =
                policy.budgetMs - (runtime.now() - started) - delay;
            if (afterPause < policy.minAttemptMs) throw error;
            options.onRetry(attempt + 1, decision.reason);
            await runtime.sleep(delay);
        }
    }
}

/** Токен DI: подмена времени и пауз (тесты). По умолчанию реальные. */
export const APRIL_CONNECT_RETRY_RUNTIME = Symbol(
    'APRIL_CONNECT_RETRY_RUNTIME',
);
