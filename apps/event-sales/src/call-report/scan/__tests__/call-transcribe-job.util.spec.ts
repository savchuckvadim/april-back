import { yandexTranscribeBudgetMs } from '@lib/call-lib';
import { transcribeJobOptions } from '../call-transcribe-job.util';

const configOf = (values: Record<string, string> = {}) =>
    ({ get: (key: string) => values[key] }) as never;

describe('transcribeJobOptions', () => {
    it('две попытки с паузой 60 с; задание не оставляет следов в очереди', () => {
        expect(transcribeJobOptions(configOf())).toMatchObject({
            attempts: 2,
            backoff: { type: 'fixed', delay: 60_000 },
            removeOnComplete: true,
            removeOnFail: true,
        });
    });

    it('срок — не меньше полного ожидания Яндекса, больше прежних 45 минут', () => {
        const { timeout } = transcribeJobOptions(configOf());
        expect(timeout).toBe(yandexTranscribeBudgetMs(() => undefined));
        expect(timeout).toBeGreaterThan(45 * 60_000);
    });

    it('env CALL_REPORT_JOB_TIMEOUT_MS больше бюджета Яндекса — действует он', () => {
        const big = String(24 * 60 * 60_000);
        expect(
            transcribeJobOptions(configOf({ CALL_REPORT_JOB_TIMEOUT_MS: big }))
                .timeout,
        ).toBe(Number(big));
    });

    it('мусор в env — как не задан', () => {
        expect(
            transcribeJobOptions(
                configOf({ CALL_REPORT_JOB_TIMEOUT_MS: 'abc' }),
            ).timeout,
        ).toBe(transcribeJobOptions(configOf()).timeout);
    });
});
