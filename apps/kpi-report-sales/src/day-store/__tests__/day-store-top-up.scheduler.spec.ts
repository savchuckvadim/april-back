import { DAY_STORE_TOP_UP_CRON } from '../constants/day-store-gate.const';
import { DayStoreTopUpScheduler } from '../cron/day-store-top-up.scheduler';

describe('DayStoreTopUpScheduler', () => {
    it('тик — раз в минуту', () => {
        expect(DAY_STORE_TOP_UP_CRON).toBe('* * * * *');
    });

    it('тик запускает расписание; ошибка не выходит наружу', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation();
        const service = { runDue: jest.fn(() => Promise.resolve([])) };
        const scheduler = new DayStoreTopUpScheduler(service as never);
        await scheduler.tick();
        expect(service.runDue).toHaveBeenCalledTimes(1);
        service.runDue.mockRejectedValueOnce(new Error('сбой'));
        await expect(scheduler.tick()).resolves.toBeUndefined();
        warn.mockRestore();
    });

    it('пока прошлый тик не закончил — новый пропускается', async () => {
        let finish: () => void = () => undefined;
        const service = {
            runDue: jest.fn(
                () =>
                    new Promise<string[]>(resolve => {
                        finish = () => resolve([]);
                    }),
            ),
        };
        const scheduler = new DayStoreTopUpScheduler(service as never);
        const first = scheduler.tick();
        await scheduler.tick();
        expect(service.runDue).toHaveBeenCalledTimes(1);
        finish();
        await first;
        void scheduler.tick();
        expect(service.runDue).toHaveBeenCalledTimes(2);
    });
});
