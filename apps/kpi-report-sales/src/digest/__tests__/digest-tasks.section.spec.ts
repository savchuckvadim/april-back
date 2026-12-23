import { Logger } from '@nestjs/common';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import type { DigestTasksSettingsPort } from '../services/digest-tasks-settings.reader';
import type {
    DigestDayPartition,
    DigestPlannedPartition,
} from '../types/digest-partition.type';
import { DigestSupersededError } from '../lib/digest-superseded.error';
import { DigestOverdueTasksLoader } from '../use-cases/digest-overdue-tasks.loader';
import { DigestTasksLoader } from '../use-cases/digest-tasks.loader';
import { DigestTasksSection } from '../use-cases/digest-tasks.section';
import { TZ } from './digest-tasks.fixture';

/**
 * Секция задач дайджеста: выключено — ни одного запроса задач; нет группы
 * обзвона — null без запросов; включено — задачи дня по запрошенным и всем
 * ответственным дня. Часть B дайджеста по частям: задачи дня — раньше
 * «просрочено сейчас»; состояние раздела — ready / off / failed.
 */

afterEach(() => jest.restoreAllMocks());

const DAY = '2026-12-11' as IsoDate;
const NOW = new Date('2026-12-12T10:00:00+03:00');

const day: DigestDayPartition = {
    date: DAY,
    byUser: {
        '7': {
            counters: {} as never,
            records: [],
        },
    },
    usersCount: 1,
    elements: 1,
    truncated: false,
    builtAt: '',
};
const planned: DigestPlannedPartition = {
    date: DAY,
    byUser: {},
    elements: 0,
    truncated: false,
    builtAt: '',
};

function createContext(options: {
    settings?: DigestTasksSettingsPort;
    groupId?: number;
    checkpoint?: () => Promise<void>;
}) {
    const pending: string[] = [];
    const getList = jest.fn<void, [string, Record<string, unknown>?]>(key => {
        pending.push(key);
    });
    const historyList = jest.fn<void, [string, { taskId: number | string }]>(
        key => {
            pending.push(key);
        },
    );
    const callBatchWithConcurrency = jest.fn(() => {
        const result: Record<string, unknown> = {};
        for (const key of pending.splice(0)) {
            result[key] = key.startsWith('hist_')
                ? { list: [] }
                : { tasks: [] };
        }
        return Promise.resolve([
            { result, result_error: {}, result_total: {}, result_next: {} },
        ] as unknown as IBitrixBatchResponseResult[]);
    });
    const store = new Map<string, unknown>();
    const partitions = {
        get: jest.fn(() => Promise.resolve(null)),
        set: jest.fn(() => Promise.resolve()),
        getMany: jest.fn((_domain: string, keys: readonly string[]) =>
            Promise.resolve(keys.map(key => store.get(key) ?? null)),
        ),
        setMany: jest.fn(() => Promise.resolve()),
    };
    const portalModel = {
        getTimezone: jest.fn(() => TZ),
        getConfiguredSalesTaskGroupId: jest.fn(() => options.groupId),
    };
    const section = new DigestTasksSection({
        domain: 'a.bitrix24.ru',
        bitrix: {
            batch: { task: { getList, historyList } },
            api: { callBatchWithConcurrency },
        },
        portalModel,
        partitions: partitions as never,
        settings: options.settings,
        checkpoint: options.checkpoint,
        logger: new Logger('test'),
    });
    return { section, getList, historyList, portalModel };
}

const filters = {
    kind: 'day' as const,
    date: DAY,
    departament: [{ ID: '42', NAME: 'Анна', LAST_NAME: 'Корчагина' }],
};

const settingsOf = (enabled: boolean): DigestTasksSettingsPort => ({
    read: jest.fn(() => Promise.resolve({ enabled, dayStartHour: 9 })),
});

describe('DigestTasksSection: задачи дня в дайджесте', () => {
    it('настройка выключена — ни одного запроса задач, tasks: null', async () => {
        const ctx = createContext({ settings: settingsOf(false), groupId: 89 });

        const result = await ctx.section.load(
            DAY,
            filters,
            [day, planned],
            { now: NOW, force: false },
            [],
        );

        expect(result.tasks).toBeNull();
        expect(result.tasksMeta).toEqual({
            enabled: false,
            dayStart: null,
            computedAt: null,
            truncated: false,
        });
        expect(ctx.getList).not.toHaveBeenCalled();
        expect(ctx.historyList).not.toHaveBeenCalled();
        expect(
            ctx.portalModel.getConfiguredSalesTaskGroupId,
        ).not.toHaveBeenCalled();
    });

    it('порта настроек нет или он упал — задачи выключены, дайджест не падает', async () => {
        const broken: DigestTasksSettingsPort = {
            read: jest.fn(() => Promise.reject(new Error('db down'))),
        };
        for (const settings of [undefined, broken]) {
            const ctx = createContext({ settings, groupId: 89 });
            const result = await ctx.section.load(
                DAY,
                filters,
                [day, planned],
                { now: NOW, force: false },
                [],
            );
            expect(result.tasks).toBeNull();
            expect(ctx.getList).not.toHaveBeenCalled();
        }
    });

    it('включено, группа обзвона не задана — null без запросов, enabled: true', async () => {
        const ctx = createContext({ settings: settingsOf(true) });
        const warnings: string[] = [];

        const result = await ctx.section.load(
            DAY,
            filters,
            [day, planned],
            { now: NOW, force: false },
            warnings,
        );

        expect(result.tasks).toBeNull();
        expect(result.tasksMeta.enabled).toBe(true);
        expect(result.tasksMeta.computedAt).toBeNull();
        expect(ctx.getList).not.toHaveBeenCalled();
        expect(warnings).toEqual([]);
    });

    it('включено: задачи по запрошенным и всем ответственным дня, метаданные подсчёта', async () => {
        const ctx = createContext({ settings: settingsOf(true), groupId: 89 });

        const result = await ctx.section.load(
            DAY,
            filters,
            [day, planned],
            { now: NOW, force: false },
            [],
        );

        expect(Object.keys(result.tasks?.byUser ?? {}).sort()).toEqual([
            '42',
            '7',
        ]);
        expect(
            new Set(
                ctx.getList.mock.calls.map(call => call[1]?.RESPONSIBLE_ID),
            ),
        ).toEqual(new Set(['42', '7']));
        expect(result.tasksMeta).toEqual({
            enabled: true,
            dayStart: '2026-12-11T06:00:00.000Z',
            computedAt: NOW.toISOString(),
            truncated: false,
        });
        // Замер: мс «просрочено» и задач дня, счётчики задач из Битрикса.
        expect(result.timings).toEqual({
            overdueMs: expect.any(Number) as number,
            tasks: {
                ms: expect.any(Number) as number,
                tasks: 0,
                history: 0,
                source: 'Битрикс',
            },
        });
    });
});

describe('DigestTasksSection: часть B дайджеста по частям', () => {
    /** Порядок загрузчиков части B (сами загрузчики — подставные). */
    const spyLoaders = (tasks: 'есть' | 'сбой' = 'есть') => {
        const order: string[] = [];
        jest.spyOn(
            DigestTasksLoader.prototype,
            'loadForDay',
        ).mockImplementation(() => {
            order.push('задачи дня');
            return Promise.resolve(
                tasks === 'есть'
                    ? {
                          byUser: {},
                          dayStart: NOW.toISOString(),
                          computedAt: NOW.toISOString(),
                          truncated: false,
                      }
                    : null,
            );
        });
        jest.spyOn(
            DigestOverdueTasksLoader.prototype,
            'loadForDay',
        ).mockImplementation(() => {
            order.push('просрочено сейчас');
            return Promise.resolve({ byUser: {}, builtAt: NOW.toISOString() });
        });
        return order;
    };

    it('задачи дня — раньше «просрочено сейчас» (оно последнее: влияет только на «Ø все»)', async () => {
        const order = spyLoaders();
        const ctx = createContext({ settings: settingsOf(true), groupId: 89 });

        const result = await ctx.section.load(
            DAY,
            filters,
            [day, planned],
            { now: NOW, force: false },
            [],
        );

        expect(order).toEqual(['задачи дня', 'просрочено сейчас']);
        expect(result.status).toBe('ready');
        expect(result.overdue).not.toBeNull();
    });

    it('«Пересчитать» новее между задачами и «просрочено» — «просрочено» не читается, остановка не глотается', async () => {
        const order = spyLoaders();
        const ctx = createContext({
            settings: settingsOf(true),
            groupId: 89,
            checkpoint: () =>
                Promise.reject(new DigestSupersededError('a.bitrix24.ru', DAY)),
        });

        await expect(
            ctx.section.load(
                DAY,
                filters,
                [day, planned],
                { now: NOW, force: false },
                [],
            ),
        ).rejects.toBeInstanceOf(DigestSupersededError);
        expect(order).toEqual(['задачи дня']);
    });

    it('состояние раздела: выключено и без группы — off, сбой Битрикса — failed', async () => {
        spyLoaders('сбой');
        const cases = [
            { settings: settingsOf(false), groupId: 89, status: 'off' },
            { settings: settingsOf(true), groupId: undefined, status: 'off' },
            { settings: settingsOf(true), groupId: 89, status: 'failed' },
        ];
        for (const item of cases) {
            const ctx = createContext(item);
            const result = await ctx.section.load(
                DAY,
                filters,
                [day, planned],
                { now: NOW, force: false },
                [],
            );
            expect(result.status).toBe(item.status);
        }
    });

    it('настройки прочитаны заранее (до промежуточного ответа) — секция их не перечитывает', async () => {
        spyLoaders();
        const read = jest.fn(() =>
            Promise.resolve({ enabled: true, dayStartHour: 9 }),
        );
        const ctx = createContext({ settings: { read }, groupId: 89 });

        await expect(ctx.section.readSettings()).resolves.toEqual({
            enabled: true,
            dayStartHour: 9,
        });
        const result = await ctx.section.load(
            DAY,
            filters,
            [day, planned],
            { now: NOW, force: false },
            [],
            { enabled: true, dayStartHour: 9 },
        );

        expect(read).toHaveBeenCalledTimes(1);
        expect(result.status).toBe('ready');
    });

    it('настроек нет или чтение упало — readSettings: null, задачи выключены', async () => {
        const broken: DigestTasksSettingsPort = {
            read: jest.fn(() => Promise.reject(new Error('db down'))),
        };
        for (const settings of [undefined, broken]) {
            const ctx = createContext({ settings, groupId: 89 });
            await expect(ctx.section.readSettings()).resolves.toBeNull();
        }
    });
});
