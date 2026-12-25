import {
    jobAgeSeconds,
    jobRunSeconds,
    jobWaitSeconds,
} from '../jobs/job-timing.util';

const QUEUED = 1_000_000;

describe('время задачи: ожидание в очереди и счёт — отдельно', () => {
    it('ждала 3 с, считалась 7 с, всего 10 с', () => {
        const job = {
            timestamp: QUEUED,
            processedOn: QUEUED + 3_000,
            finishedOn: QUEUED + 10_000,
        };
        expect(jobWaitSeconds(job)).toBe(3);
        expect(jobRunSeconds(job)).toBe(7);
        expect(jobAgeSeconds(job, QUEUED + 10_000)).toBe(10);
    });

    it('ещё не закончена — счёт до «сейчас»', () => {
        const job = { timestamp: QUEUED, processedOn: QUEUED + 1_000 };
        expect(jobRunSeconds(job, QUEUED + 5_000)).toBe(4);
    });

    it('заданная отсрочка — не ожидание воркера', () => {
        const job = {
            timestamp: QUEUED,
            processedOn: QUEUED + 65_000,
            opts: { delay: 60_000 },
        };
        expect(jobWaitSeconds(job)).toBe(5);
    });

    it('повтор: ожидания нет — в промежутке прошлая попытка и пауза', () => {
        const job = {
            timestamp: QUEUED,
            processedOn: QUEUED + 90_000,
            attemptsMade: 1,
        };
        expect(jobWaitSeconds(job)).toBeNull();
    });

    it('нет отметок времени или часы разошлись — null и ноль, не NaN', () => {
        expect(jobWaitSeconds({})).toBeNull();
        expect(jobRunSeconds({})).toBeNull();
        expect(jobAgeSeconds({})).toBeNull();
        expect(
            jobWaitSeconds({ timestamp: QUEUED, processedOn: QUEUED - 50 }),
        ).toBe(0);
    });
});
