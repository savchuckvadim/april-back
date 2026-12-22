import type { Logger } from '@nestjs/common';
import { DigestTodayRefresher } from '../use-cases/digest-today.refresher';

interface TasksOptions {
    keepToday?: boolean;
}

const loadTasks = jest.fn<
    Promise<unknown>,
    [string, number[], TasksOptions, string[], unknown]
>();
const refreshOverdue = jest.fn<Promise<unknown>, unknown[]>();
const loadParts = jest.fn<Promise<unknown>, unknown[]>();

jest.mock('../use-cases/digest-day-partitions.loader', () => ({
    DigestDayPartitionsLoader: jest.fn().mockImplementation(() => ({
        load: (...args: unknown[]): Promise<unknown> => loadParts(...args),
    })),
}));
jest.mock('../use-cases/digest-tasks.section', () => ({
    DigestTasksSection: jest.fn().mockImplementation(() => ({
        loadTasks: (
            ...args: [string, number[], TasksOptions, string[], unknown]
        ): Promise<unknown> => loadTasks(...args),
        refreshOverdueRoster: (...args: unknown[]): Promise<unknown> =>
            refreshOverdue(...args),
    })),
}));

const NOW = new Date('2026-12-22T09:00:00Z');

const parts = {
    day: { byUser: { '10': { records: [] } } },
    planned: { byUser: { '11': { records: [] } } },
    calls: null,
    presentations: null,
    timings: {},
    sources: {},
};

describe('DigestTodayRefresher: кого обновляет фон в задачах дня', () => {
    beforeEach(() => {
        loadParts.mockReset().mockResolvedValue(parts);
        loadTasks.mockReset().mockResolvedValue({ tasks: null });
        refreshOverdue.mockReset().mockResolvedValue(null);
    });

    it('ответственные дня ∪ весь ростер: сотрудник без событий и плана (отпуск) не застывает', async () => {
        const logger = { log: jest.fn() } as unknown as Logger;
        await new DigestTodayRefresher(
            { domain: 'a.bitrix24.ru' } as never,
            {} as never,
            logger,
        ).run({
            date: '2026-12-22',
            now: NOW,
            freshSince: NOW.getTime() - 1000,
            roster: [10, 99, 100],
            overdueTtlSeconds: 1800,
        });

        const [, userIds, options] = loadTasks.mock.calls[0];
        expect([...userIds].sort((a, b) => a - b)).toEqual([10, 11, 99, 100]);
        expect(options).toMatchObject({ keepToday: true });
    });

    it('ростер пуст (структура не прочиталась): снимок «просрочено» пропускается, задачи — по ответственным дня', async () => {
        const logger = { log: jest.fn() } as unknown as Logger;
        await new DigestTodayRefresher(
            { domain: 'a.bitrix24.ru' } as never,
            {} as never,
            logger,
        ).run({
            date: '2026-12-22',
            now: NOW,
            freshSince: NOW.getTime() - 1000,
            roster: [],
            overdueTtlSeconds: 1800,
        });

        expect(refreshOverdue).not.toHaveBeenCalled();
        const [, userIds] = loadTasks.mock.calls[0];
        expect([...userIds].sort((a, b) => a - b)).toEqual([10, 11]);
    });
});
