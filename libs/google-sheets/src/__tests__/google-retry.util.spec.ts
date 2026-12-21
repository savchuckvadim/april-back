import {
    googleRetryDelayMs,
    isRetryableStatus,
    withGoogleRetries,
    type GoogleAttemptOutcome,
} from '../lib/google-retry.util';
import { fakeEnv } from './google-sheets.fixture';

const response = (status: number): GoogleAttemptOutcome<string> => ({
    kind: 'response',
    status,
    value: `ответ ${status}`,
});

/** Попытки по очереди из списка; последняя повторяется. */
const attempts = (...outcomes: GoogleAttemptOutcome<string>[]) => {
    let index = 0;
    return jest.fn(() =>
        Promise.resolve(outcomes[Math.min(index++, outcomes.length - 1)]),
    );
};

describe('повторы запросов к Google', () => {
    it('пауза: 2^n с + случайная добавка, потолок 32 с', () => {
        expect(googleRetryDelayMs(1, 0)).toBe(1_000);
        expect(googleRetryDelayMs(2, 0.5)).toBe(2_500);
        expect(googleRetryDelayMs(3, 0.999)).toBe(4_999);
        expect(googleRetryDelayMs(10, 0)).toBe(32_000);
    });

    it('повторяются 429 и 5xx; у не идемпотентной записи — только 429', () => {
        for (const status of [429, 500, 502, 503, 504]) {
            expect(isRetryableStatus(status, true)).toBe(true);
        }
        expect(isRetryableStatus(429, false)).toBe(true);
        expect(isRetryableStatus(503, false)).toBe(false);
        for (const status of [400, 401, 403, 404]) {
            expect(isRetryableStatus(status, true)).toBe(false);
        }
    });

    it('429, 503, затем 200 — три попытки, паузы растут', async () => {
        const env = fakeEnv();
        const attempt = attempts(response(429), response(503), response(200));
        const outcome = await withGoogleRetries(attempt, true, env);
        expect(outcome).toEqual(response(200));
        expect(attempt).toHaveBeenCalledTimes(3);
        expect(env.sleeps).toEqual([1_500, 2_500]);
    });

    it('5xx все 4 раза — последний ответ отдаётся как есть', async () => {
        const env = fakeEnv();
        const attempt = attempts(response(500));
        const outcome = await withGoogleRetries(attempt, true, env);
        expect(outcome).toEqual(response(500));
        expect(attempt).toHaveBeenCalledTimes(4);
        expect(env.sleeps).toHaveLength(3);
    });

    it.each([400, 403, 404])('%i — без повтора', async status => {
        const env = fakeEnv();
        const attempt = attempts(response(status), response(200));
        const outcome = await withGoogleRetries(attempt, true, env);
        expect(outcome).toEqual(response(status));
        expect(attempt).toHaveBeenCalledTimes(1);
        expect(env.sleeps).toEqual([]);
    });

    it('не идемпотентная запись: 503 и сетевой сбой не повторяются (запись могла пройти)', async () => {
        const env = fakeEnv();
        const on503 = attempts(response(503), response(200));
        expect(await withGoogleRetries(on503, false, env)).toEqual(
            response(503),
        );
        const network: GoogleAttemptOutcome<string> = {
            kind: 'network',
            error: new Error('timeout'),
        };
        const onNetwork = attempts(network, response(200));
        expect(await withGoogleRetries(onNetwork, false, env)).toBe(network);
        expect(on503).toHaveBeenCalledTimes(1);
        expect(onNetwork).toHaveBeenCalledTimes(1);
    });

    it('идемпотентный запрос: сетевой сбой повторяется', async () => {
        const env = fakeEnv();
        const onRetry = jest.fn();
        const attempt = attempts(
            { kind: 'network', error: new Error('ECONNRESET') },
            response(200),
        );
        const outcome = await withGoogleRetries(attempt, true, {
            ...env,
            onRetry,
        });
        expect(outcome).toEqual(response(200));
        expect(onRetry).toHaveBeenCalledWith(1, 'ECONNRESET');
    });
});
