import {
    DB_RETRY_FIRST_DELAY_MS,
    DB_RETRY_JITTER,
    DB_RETRY_MAX_DELAY_MS,
} from './db-retry.config';

/** Пауза перед попыткой № attempt (с нуля): 200 → 400 → 800 → 1000 мс, с разбросом. */
export function dbRetryDelayMs(attempt: number, random: number): number {
    const base = Math.min(
        DB_RETRY_FIRST_DELAY_MS * 2 ** Math.min(attempt, 10),
        DB_RETRY_MAX_DELAY_MS,
    );
    return Math.round(
        base * (1 - DB_RETRY_JITTER + 2 * DB_RETRY_JITTER * random),
    );
}
