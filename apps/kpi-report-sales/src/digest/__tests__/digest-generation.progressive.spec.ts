import type { IsoDate } from '../../shared/lib/month-segments.util';
import {
    KPI_DIGEST_CACHE_APP,
    KPI_DIGEST_RESULT_TTL_SECONDS,
    KPI_DIGEST_SOURCES,
} from '../constants/digest.const';
import { KPI_DIGEST_PARTIAL_TTL_SECONDS } from '../constants/digest-progressive.const';
import type { KpiDigestReportDto } from '../dto/digest-response.dto';
import { emptyCounters } from '../lib/digest-reduce.util';
import { DigestSupersededError } from '../lib/digest-superseded.error';
import type { DigestTasksSettings } from '../services/digest-tasks-settings.reader';
import type { DigestPresentationsPartition } from '../types/digest-presentations.type';
import type {
    DigestDayBase,
    DigestDayPresentations,
} from '../use-cases/digest-day-partitions.loader';
import { DigestGeneration } from '../use-cases/digest-generation';
import type { DigestTasksSectionResult } from '../use-cases/digest-tasks.section';

/**
 * Дайджест по частям на уровне генерации (загрузчики — подставные):
 * порядок A → B → C, промежуточные ответы после основы и после задач, только
 * если следующая часть не успела; всё быстрое — сразу итог; без
 * `progressive` — как раньше; «Ø все» в промежуточном до задач — null, после
 * задач — то же, что в итоге; сбои частей — failed с предупреждением;
 * «Пересчитать» посреди частей — ни промежуточных дальше, ни итога.
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const DAY = '2026-12-23' as IsoDate;
const NOW = new Date('2026-12-23T09:19:00.000Z');
const RESULT_KEY = `v1:result:${DAY}:7_42`;
const SLOW_MS = 15;

const delay = (ms: number) =>
    new Promise<void>(resolve => setTimeout(resolve, ms));

const filters = {
    kind: 'day' as const,
    date: DAY,
    departament: [
        { ID: '42', NAME: 'Анна', LAST_NAME: 'К' },
        { ID: '7', NAME: 'Пётр', LAST_NAME: 'П' },
    ],
};

/** Основа дня: события у 42 и 7, план пуст, звонков нет. */
const baseOf = (): DigestDayBase => ({
    day: {
        date: DAY,
        byUser: {
            '42': { counters: emptyCounters(), records: [] },
            '7': { counters: emptyCounters(), records: [] },
        },
        usersCount: 2,
        elements: 2,
        truncated: false,
        builtAt: NOW.toISOString(),
    },
    planned: {
        date: DAY,
        byUser: {},
        elements: 0,
        truncated: false,
        builtAt: NOW.toISOString(),
    },
    calls: null,
    sources: {
        day: KPI_DIGEST_SOURCES.bitrix,
        planned: KPI_DIGEST_SOURCES.bitrix,
        calls: KPI_DIGEST_SOURCES.bitrix,
    },
    timings: {
        records: { ms: 1, source: KPI_DIGEST_SOURCES.bitrix },
        calls: { ms: 1, source: KPI_DIGEST_SOURCES.bitrix },
    },
});

/** Задачи посчитаны; «просрочено» — ещё у 99 (его нет в событиях дня). */
const tasksOf = (
    overrides: Partial<DigestTasksSectionResult> = {},
): DigestTasksSectionResult => ({
    overdue: { byUser: { '42': 1, '99': 2 }, builtAt: NOW.toISOString() },
    tasks: {
        byUser: {},
        dayStart: '2026-12-23T05:00:00.000Z',
        computedAt: NOW.toISOString(),
        truncated: false,
    },
    tasksMeta: {
        enabled: true,
        dayStart: '2026-12-23T05:00:00.000Z',
        computedAt: NOW.toISOString(),
        truncated: false,
    },
    status: 'ready',
    timings: { overdueMs: 1, tasks: { ms: 1, tasks: 0, history: 0 } },
    userCount: 3,
    ...overrides,
});

const presentationsPartition: DigestPresentationsPartition = {
    date: DAY,
    items: [],
    sales: [],
    truncated: false,
    warnings: [],
    builtAt: NOW.toISOString(),
};

const presentationsOf = (
    value: DigestPresentationsPartition | null,
): DigestDayPresentations => ({
    value,
    source: KPI_DIGEST_SOURCES.bitrix,
    ms: 1,
    stats: null,
});

interface SetupOptions {
    /** Задачи (часть B) не успевают за окно. */
    slowTasks?: boolean;
    /** Презентации (часть C) не успевают за окно. */
    slowPresentations?: boolean;
    tasks?: DigestTasksSectionResult;
    presentations?: DigestDayPresentations;
    settings?: DigestTasksSettings | null;
    /** Предупреждение, которое добавит часть B, пока считается. */
    tasksWarning?: string;
}

function setup(options: SetupOptions = {}) {
    const order: string[] = [];
    const loader = {
        loadBase: jest.fn(() => {
            order.push('A: записи, план, звонки');
            return Promise.resolve(baseOf());
        }),
        loadPresentations: jest.fn(
            async (_date: IsoDate, _timing: unknown, warnings: string[]) => {
                order.push('C: презентации');
                if (options.slowPresentations) await delay(SLOW_MS);
                const part =
                    options.presentations ??
                    presentationsOf(presentationsPartition);
                if (!part.value) {
                    warnings.push('Презентации и продажи недоступны: 503');
                }
                return part;
            },
        ),
    };
    const section = {
        readSettings: jest.fn(() => {
            order.push('настройки задач');
            return Promise.resolve(
                options.settings === undefined
                    ? { enabled: true, dayStartHour: 9 }
                    : options.settings,
            );
        }),
        load: jest.fn(
            async (
                _date: IsoDate,
                _filters: unknown,
                _parts: unknown,
                _timing: unknown,
                warnings: string[],
            ) => {
                order.push('B: задачи дня, затем «просрочено»');
                if (options.tasksWarning) warnings.push(options.tasksWarning);
                if (options.slowTasks) await delay(SLOW_MS);
                return options.tasks ?? tasksOf();
            },
        ),
    };
    const results = {
        setPartial: jest.fn(() => Promise.resolve()),
        setReady: jest.fn(() => Promise.resolve()),
    };
    const logger = { log: jest.fn(), warn: jest.fn() };
    const partials: KpiDigestReportDto[] = [];
    const generation = new DigestGeneration({
        domain: DOMAIN,
        fields: {
            catalog: { types: [], actions: [], noresultReasons: [] },
            listId: '55',
        },
        results,
        loader,
        section,
        logger,
    });
    const run = (
        progressive = true,
        checkpoint?: () => Promise<void>,
    ): Promise<KpiDigestReportDto> =>
        generation.run(filters, {
            now: NOW,
            progressive,
            partialGraceMs: 0,
            checkpoint,
            onPartial: report => {
                partials.push(report);
                order.push('промежуточный ответ');
                return Promise.resolve();
            },
        });
    return { run, order, partials, results, loader, section, logger };
}

describe('DigestGeneration: дайджест по частям', () => {
    it('порядок A → B → C; промежуточные после основы и после задач; итог — со всеми разделами', async () => {
        const ctx = setup({ slowTasks: true, slowPresentations: true });

        const report = await ctx.run();

        expect(ctx.order).toEqual([
            'A: записи, план, звонки',
            'настройки задач',
            'B: задачи дня, затем «просрочено»',
            'промежуточный ответ',
            'C: презентации',
            'промежуточный ответ',
        ]);
        const [afterBase, afterTasks] = ctx.partials;
        expect(afterBase.sections).toEqual({
            tasks: 'pending',
            presentations: 'pending',
        });
        expect(afterBase.employees.map(row => row.tasks)).toEqual([null, null]);
        expect(afterBase.summary.tasks).toBeNull();
        expect(afterBase.presentations).toBeNull();
        // Задачи включены: фронт рисует колонки задач с «…», а не прячет их.
        expect(afterBase.tasksMeta.enabled).toBe(true);
        // Основа уже на экране.
        expect(afterBase.employees.map(row => row.userId)).toEqual([42, 7]);

        expect(afterTasks.sections).toEqual({
            tasks: 'ready',
            presentations: 'pending',
        });
        expect(afterTasks.presentations).toBeNull();
        expect(afterTasks.summary.tasks).not.toBeNull();

        expect(report.sections).toEqual({
            tasks: 'ready',
            presentations: 'ready',
        });
        expect(report.presentations).not.toBeNull();
    });

    it('конверты: два partial (10 мин), затем ready с прежним TTL — по тому же ключу и строго по порядку', async () => {
        const ctx = setup({ slowTasks: true, slowPresentations: true });

        const report = await ctx.run();

        expect(ctx.results.setPartial).toHaveBeenCalledTimes(2);
        for (const call of ctx.results.setPartial.mock.calls as unknown[][]) {
            expect(call[0]).toBe(KPI_DIGEST_CACHE_APP);
            expect(call[1]).toBe(DOMAIN);
            expect(call[2]).toBe(RESULT_KEY);
            expect(call[4]).toBe(KPI_DIGEST_PARTIAL_TTL_SECONDS);
        }
        expect(ctx.results.setReady).toHaveBeenCalledWith(
            KPI_DIGEST_CACHE_APP,
            DOMAIN,
            RESULT_KEY,
            report,
            KPI_DIGEST_RESULT_TTL_SECONDS,
        );
        const [first, second] = ctx.results.setPartial.mock.invocationCallOrder;
        const [ready] = ctx.results.setReady.mock.invocationCallOrder;
        expect(first).toBeLessThan(second);
        expect(second).toBeLessThan(ready);
        // В журнале — когда ушли промежуточные ответы.
        expect(ctx.logger.log).toHaveBeenCalledWith(
            expect.stringContaining('промежуточные ответы через'),
        );
    });

    it('«Ø все»: до задач делитель null, после задач — тот же, что в итоге', async () => {
        const ctx = setup({ slowTasks: true, slowPresentations: true });

        const report = await ctx.run();

        const [afterBase, afterTasks] = ctx.partials;
        expect(afterBase.summary.usersCount).toBeNull();
        // 42 и 7 — из событий, 99 — только из «просрочено сейчас».
        expect(afterTasks.summary.usersCount).toBe(3);
        expect(report.summary.usersCount).toBe(afterTasks.summary.usersCount);
        expect(report.summary.totals).toEqual(afterTasks.summary.totals);
        expect(report.summary.callsUsersCount).toBe(
            afterBase.summary.callsUsersCount,
        );
    });

    it('всё из готовой копии или базы (части успевают) — без промежуточных, сразу итог', async () => {
        const ctx = setup();

        const report = await ctx.run();

        expect(ctx.partials).toEqual([]);
        expect(ctx.results.setPartial).not.toHaveBeenCalled();
        expect(ctx.results.setReady).toHaveBeenCalledTimes(1);
        expect(report.sections).toEqual({
            tasks: 'ready',
            presentations: 'ready',
        });
        expect(ctx.logger.log).not.toHaveBeenCalledWith(
            expect.stringContaining('промежуточные'),
        );
    });

    it('задачи из базы мгновенно, презентации долго — один промежуточный, уже с задачами', async () => {
        const ctx = setup({ slowPresentations: true });

        await ctx.run();

        expect(ctx.partials).toHaveLength(1);
        expect(ctx.partials[0].sections).toEqual({
            tasks: 'ready',
            presentations: 'pending',
        });
        expect(ctx.partials[0].summary.usersCount).toBe(3);
    });

    it('без progressive (старый фронт) — промежуточных нет даже при долгих частях', async () => {
        const ctx = setup({ slowTasks: true, slowPresentations: true });

        const report = await ctx.run(false);

        expect(ctx.partials).toEqual([]);
        expect(ctx.results.setPartial).not.toHaveBeenCalled();
        expect(ctx.results.setReady).toHaveBeenCalledTimes(1);
        expect(report.summary.usersCount).toBe(3);
    });

    it('задачи выключены — в промежуточном tasksMeta «выключено», после части B — off', async () => {
        const ctx = setup({
            slowTasks: true,
            settings: { enabled: false, dayStartHour: 9 },
            tasks: tasksOf({
                tasks: null,
                tasksMeta: {
                    enabled: false,
                    dayStart: null,
                    computedAt: null,
                    truncated: false,
                },
                status: 'off',
            }),
        });

        const report = await ctx.run();

        expect(ctx.partials[0].tasksMeta.enabled).toBe(false);
        // «Просрочено» считается и без задач дня — «Ø все» ждёт часть B.
        expect(ctx.partials[0].sections.tasks).toBe('pending');
        expect(ctx.partials[0].summary.usersCount).toBeNull();
        expect(report.sections.tasks).toBe('off');
        expect(report.summary.usersCount).toBe(3);
    });

    it('fail-open: задачи и презентации упали — failed и предупреждения, основа отдаётся', async () => {
        const ctx = setup({
            tasks: tasksOf({ tasks: null, overdue: null, status: 'failed' }),
            presentations: presentationsOf(null),
            tasksWarning: 'Задачи дня недоступны: QUERY_LIMIT_EXCEEDED',
        });

        const report = await ctx.run();

        expect(report.sections).toEqual({
            tasks: 'failed',
            presentations: 'failed',
        });
        expect(report.warnings).toEqual([
            'Задачи дня недоступны: QUERY_LIMIT_EXCEEDED',
            'Презентации и продажи недоступны: 503',
        ]);
        expect(report.employees).toHaveLength(2);
        expect(report.summary.usersCount).toBe(2);
    });

    it('предупреждения промежуточного — на момент начала части (часть B ещё не сказала своё)', async () => {
        const ctx = setup({
            slowTasks: true,
            tasksWarning: 'Задачи дня недоступны: 503',
        });

        const report = await ctx.run();

        expect(ctx.partials[0].warnings).toEqual([]);
        expect(report.warnings).toEqual(['Задачи дня недоступны: 503']);
    });

    it('«Пересчитать» посреди частей: после основы промежуточный ушёл, дальше — ни промежуточных, ни итога', async () => {
        const ctx = setup({ slowTasks: true, slowPresentations: true });
        let checks = 0;
        // Первая проверка (после основы) — пересчёта нет, вторая (после
        // задач) — «Пересчитать» уже новее.
        const checkpoint = () =>
            ++checks > 1
                ? Promise.reject(new DigestSupersededError(DOMAIN, DAY))
                : Promise.resolve();

        await expect(ctx.run(true, checkpoint)).rejects.toBeInstanceOf(
            DigestSupersededError,
        );

        expect(ctx.partials).toHaveLength(1);
        expect(ctx.loader.loadPresentations).not.toHaveBeenCalled();
        expect(ctx.results.setReady).not.toHaveBeenCalled();
    });

    it('сбой записи промежуточного — предупреждение в журнал, итог пишется', async () => {
        const ctx = setup({ slowTasks: true });
        ctx.results.setPartial.mockRejectedValueOnce(
            new Error('Redis недоступен'),
        );

        const report = await ctx.run();

        expect(ctx.logger.warn).toHaveBeenCalledWith(
            expect.stringContaining('промежуточный ответ не отправлен'),
        );
        expect(ctx.results.setReady).toHaveBeenCalledWith(
            KPI_DIGEST_CACHE_APP,
            DOMAIN,
            RESULT_KEY,
            report,
            KPI_DIGEST_RESULT_TTL_SECONDS,
        );
    });
});
