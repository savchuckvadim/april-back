import { applyRehearsalMode, formatRehearsalReport } from '../rehearsal-mode';
import { makeApp, makeAppWithCronAndQueue, makeLogger } from './fake-app';

describe('formatRehearsalReport', () => {
    it('называет роль, остановленное расписание и работающие очереди', () => {
        const text = formatRehearsalReport({
            cronJobs: ['deal-audit'],
            intervals: [],
            timeouts: [],
        });

        expect(text).toContain('APP_ROLE=rehearsal');
        expect(text).toContain('кроны остановлены: 1 (deal-audit)');
        expect(text).toContain('интервалы сняты: нет');
        expect(text).toContain('воркеры очередей работают');
        expect(text).not.toContain('на паузе');
    });
});

describe('applyRehearsalMode', () => {
    it('останавливает кроны, интервалы и таймауты, а очереди оставляет работать', async () => {
        const { app, job, queue } = makeAppWithCronAndQueue();
        const logger = makeLogger();

        const report = await applyRehearsalMode(app, logger);

        expect(report).toEqual({
            cronJobs: ['sync'],
            intervals: ['poll-im'],
            timeouts: ['warmup'],
        });
        expect(job.stop).toHaveBeenCalledTimes(1);
        expect(queue.pause).not.toHaveBeenCalled();
    });

    it('предупреждает в лог с пометкой для Telegram', async () => {
        const { app } = makeAppWithCronAndQueue();
        const logger = makeLogger();

        await applyRehearsalMode(app, logger);

        expect(logger.warn).toHaveBeenCalledWith(
            expect.stringContaining('APP_ROLE=rehearsal'),
            { telegram: true },
        );
    });

    it('приложение без расписания и очередей: пустой отчёт, без ошибок', async () => {
        await expect(
            applyRehearsalMode(makeApp(new Map()), makeLogger()),
        ).resolves.toEqual({ cronJobs: [], intervals: [], timeouts: [] });
    });
});
