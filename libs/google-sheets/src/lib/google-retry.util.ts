/**
 * Повторы запросов к Google: усечённая экспоненциальная пауза
 * min(2^n с + до 1 с случайно, 32 с), не больше 4 попыток. Повторяются
 * 429 и 5xx; сетевой сбой — только у идемпотентного запроса; у не
 * идемпотентной записи (дописать строки) — только 429: при 5xx или
 * таймауте запись могла пройти, повтор дал бы дубли. 400/403/404 не
 * повторяются. Ожидание и случайность — параметрами (тесты без часов).
 */
import {
    GOOGLE_RATE_LIMIT_STATUS,
    GOOGLE_RETRY,
    GOOGLE_RETRYABLE_STATUSES,
} from '../constants/google-sheets.const';

/** Пауза перед повтором после попытки `attempt` (с 1). */
export function googleRetryDelayMs(attempt: number, random: number): number {
    const exponential = GOOGLE_RETRY.baseDelayMs * 2 ** (attempt - 1);
    const jitter = Math.floor(random * GOOGLE_RETRY.maxJitterMs);
    return Math.min(exponential + jitter, GOOGLE_RETRY.maxDelayMs);
}

/** Повторять ли ответ с таким статусом. */
export function isRetryableStatus(
    status: number,
    idempotent: boolean,
): boolean {
    if (status === GOOGLE_RATE_LIMIT_STATUS) return true;
    return idempotent && GOOGLE_RETRYABLE_STATUSES.includes(status);
}

/** Исход попытки: ответ или сетевой сбой. */
export type GoogleAttemptOutcome<T> =
    | { kind: 'response'; status: number; value: T }
    | { kind: 'network'; error: Error };

/** Окружение повторов: ожидание, случайность, счётчик повторов. */
export interface GoogleRetryEnv {
    sleep: (ms: number) => Promise<void>;
    random: () => number;
    onRetry?: (attempt: number, reason: string) => void;
}

/**
 * Попытки до первого не повторяемого исхода или предела: последний исход
 * возвращается как есть — разбирает вызывающий (ошибка по статусу или
 * сетевой сбой).
 */
export async function withGoogleRetries<T>(
    attempt: () => Promise<GoogleAttemptOutcome<T>>,
    idempotent: boolean,
    env: GoogleRetryEnv,
): Promise<GoogleAttemptOutcome<T>> {
    let outcome = await attempt();
    for (let index = 1; index < GOOGLE_RETRY.maxAttempts; index += 1) {
        const retryable =
            outcome.kind === 'network'
                ? idempotent
                : isRetryableStatus(outcome.status, idempotent);
        if (!retryable) return outcome;
        env.onRetry?.(
            index,
            outcome.kind === 'network'
                ? outcome.error.message
                : `HTTP ${outcome.status}`,
        );
        await env.sleep(googleRetryDelayMs(index, env.random()));
        outcome = await attempt();
    }
    return outcome;
}
