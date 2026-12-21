import { GoogleSheetsRateLimiter } from '../services/google-sheets-rate-limiter.service';
import { fakeEnv } from './google-sheets.fixture';

describe('GoogleSheetsRateLimiter', () => {
    it('к одной таблице — не чаще раза в секунду, другие таблицы не ждут', async () => {
        const env = fakeEnv();
        const limiter = new GoogleSheetsRateLimiter(env);
        await limiter.wait('a');
        await Promise.all([limiter.wait('a'), limiter.wait('a')]);
        await limiter.wait('b');
        expect(env.sleeps).toEqual([1_000, 1_000]);
    });

    it('прошла секунда — без ожидания', async () => {
        const env = fakeEnv();
        const limiter = new GoogleSheetsRateLimiter(env);
        await limiter.wait('a');
        env.advance(1_500);
        await limiter.wait('a');
        expect(env.sleeps).toEqual([]);
    });
});
