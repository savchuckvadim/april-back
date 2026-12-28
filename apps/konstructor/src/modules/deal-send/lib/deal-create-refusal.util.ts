import { readBitrixErrorBody } from '@lib/bitrix';

/** Лимит частоты запросов: отказ приходит со статусом 503. */
const QUERY_LIMIT_EXCEEDED = 'QUERY_LIMIT_EXCEEDED';
/** Лимит времени метода. */
const TOO_MANY_REQUESTS = 429;

/**
 * Почему Битрикс отказался создать сделку:
 * - `busy` — лимит запросов или времени метода: тот же запрос пройдёт позже;
 * - `rejected` — ошибка в полях или правах: повтор получит тот же ответ.
 */
export type DealCreateRefusal = 'busy' | 'rejected';

/**
 * Отказ означает, что сделки точно нет. null — исход неизвестен (таймаут,
 * обрыв, 5xx): Битрикс мог её создать, и сразу создавать ещё одну нельзя.
 */
export const dealCreateRefusalOf = (
    error: unknown,
): DealCreateRefusal | null => {
    const { status, code } = readBitrixErrorBody(error);
    if (code === QUERY_LIMIT_EXCEEDED || status === TOO_MANY_REQUESTS) {
        return 'busy';
    }
    return status !== null && status >= 400 && status < 500 ? 'rejected' : null;
};
