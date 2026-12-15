import { dbRetryDelayMs } from '../db-retry-delay';

describe('dbRetryDelayMs — пауза между попытками', () => {
    it('растёт 200 → 400 → 800 и упирается в 1000 мс', () => {
        expect([0, 1, 2, 3, 4, 50].map(n => dbRetryDelayMs(n, 0.5))).toEqual([
            200, 400, 800, 1000, 1000, 1000,
        ]);
    });

    it('разброс ±20 %', () => {
        expect(dbRetryDelayMs(0, 0)).toBe(160);
        expect(dbRetryDelayMs(0, 1)).toBe(240);
    });
});
