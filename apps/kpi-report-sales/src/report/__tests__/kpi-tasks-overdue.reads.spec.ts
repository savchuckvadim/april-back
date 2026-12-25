import { REPORT_TASK_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import { ETimeZone } from '@lib/shared/lib/date';
import {
    factRow,
    readySync,
    taskStoreFixture,
    type TaskStoreFixtureOptions,
} from '../../task-store/source/__tests__/task-store-source.fixture';
import { normalizeReportPeriod } from '../../shared/lib/date-util';
import { REPORT_TASKS_OVERDUE_COLUMN } from '../lib/report-extra-columns.util';
import type { ReportRowColumn } from '../lib/report-row.util';
import {
    reportCellKey,
    type ReportTruncatedCells,
} from '../lib/report-truncation.util';
import type {
    KpiReportExtrasBitrix,
    KpiReportExtrasLoader,
} from '../use-cases/kpi-report-extras.loader';
import { KpiTasksOverdueReads } from '../use-cases/kpi-tasks-overdue.reads';

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const NOW = new Date('2026-12-23T07:00:00Z');
const TASKS_COLUMN = {
    kind: 'tasks',
    innerCode: REPORT_TASKS_OVERDUE_COLUMN.innerCode,
    name: REPORT_TASKS_OVERDUE_COLUMN.name,
} as unknown as ReportRowColumn;
const DEPARTAMENT = [
    { ID: '7', NAME: 'Анна', LAST_NAME: '' },
    { ID: '8', NAME: 'Пётр', LAST_NAME: '' },
];

/** Июнь — закрытый месяц (есть кэш), декабрь — текущий. */
const setup = (
    options: TaskStoreFixtureOptions & {
        from?: string;
        to?: string;
        force?: boolean;
        groupId?: number;
        withStore?: boolean;
        /** Битрикс упёрся в предохранитель у сотрудника 8. */
        truncated8?: boolean;
    } = {},
) => {
    const store = taskStoreFixture({
        rows: [
            // Просрочена: открыта, срок 10.12 прошёл.
            factRow(1, { deadlineAt: new Date('2026-12-10T15:00:00Z') }),
            factRow(2, { deadlineAt: new Date('2026-12-11T15:00:00Z') }),
            // Закрыта вовремя — не просрочка.
            factRow(3, {
                status: 5,
                closedAt: new Date('2026-12-09T10:00:00Z'),
            }),
            // У Петра — закрыта позже срока.
            factRow(4, {
                responsibleId: 8,
                status: 5,
                closedAt: new Date('2026-12-12T10:00:00Z'),
            }),
        ],
        ...options,
    });
    const tasksOverdue = jest.fn(
        (
            _departament: unknown,
            _period: unknown,
            _columns: unknown,
            _now: Date,
            cells?: ReportTruncatedCells,
        ) => {
            if (options.truncated8) {
                cells?.add(
                    reportCellKey('8', REPORT_TASKS_OVERDUE_COLUMN.innerCode),
                );
            }
            return Promise.resolve(
                new Map([
                    ['7', 2],
                    ['8', 5],
                ]),
            );
        },
    );
    const loaderOf = jest.fn(
        () => ({ tasksOverdue }) as unknown as KpiReportExtrasLoader,
    );
    const cache = {
        getEnvelope: jest.fn(() => Promise.resolve(null)),
        setReady: jest.fn(() => Promise.resolve()),
    };
    const logger = { log: jest.fn<void, [string]>() };
    const truncated: ReportTruncatedCells = new Set<string>();
    const reads = new KpiTasksOverdueReads({
        departament: DEPARTAMENT,
        period: normalizeReportPeriod(
            options.from ?? '2026-12-01',
            options.to ?? '2026-12-31',
        ),
        columns: [TASKS_COLUMN],
        now: NOW,
        force: options.force === true,
        portal: {
            domain: DOMAIN,
            timezone: () => ETimeZone.EUROPE_MOSCOW,
            taskGroupId: () => ('groupId' in options ? options.groupId : 89),
        },
        cache: cache as never,
        taskStore: options.withStore === false ? undefined : store.source,
        bitrix: {
            own: () => Promise.resolve({} as KpiReportExtrasBitrix),
            main: {} as KpiReportExtrasBitrix,
        },
        loaderOf,
        truncated,
        logger,
    });
    return { ...store, reads, tasksOverdue, cache, logger, truncated };
};

describe('KpiTasksOverdueReads: «Просрочено (задачи)» отчёта', () => {
    it('режим on — из базы тем же правилом, без Битрикса и без кэша закрытых месяцев', async () => {
        const { reads, tasksOverdue, cache, logger, facts } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            from: '2026-12-01',
            to: '2026-12-31',
        });
        expect(await reads.flight().get()).toEqual(
            new Map([
                ['7', 2],
                ['8', 1],
            ]),
        );
        expect(tasksOverdue).not.toHaveBeenCalled();
        expect(cache.getEnvelope).not.toHaveBeenCalled();
        expect(cache.setReady).not.toHaveBeenCalled();
        expect(facts.findInRanges).toHaveBeenCalledWith({
            portalId: 5n,
            groupId: 89,
            responsibleIds: [7, 8],
            ranges: [
                {
                    deadlineFrom: new Date('2026-11-30T21:00:00Z'),
                    deadlineTo: new Date('2026-12-31T21:00:00Z'),
                },
            ],
        });
        expect(logger.log).toHaveBeenCalledWith(
            expect.stringMatching(
                new RegExp(
                    `^\\[report\\] ${DOMAIN} просрочки задач \\d+ мс \\(база\\)$`,
                ),
            ),
        );
    });

    it('число до дочитки — тем же правилом по строкам базы, без Битрикса и дочитки; хранилища нет — null', async () => {
        const asOf = new Date('2026-12-22T15:05:00Z');
        const { reads, tasksOverdue, entry } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            sync: readySync({ deltaAt: asOf }),
        });
        expect(await reads.beforeRefresh()).toEqual({
            counts: new Map([
                ['7', 2],
                ['8', 1],
            ]),
            asOf,
        });
        expect(entry.refresh).not.toHaveBeenCalled();
        expect(tasksOverdue).not.toHaveBeenCalled();

        const bare = setup({ withStore: false });
        expect(await bare.reads.beforeRefresh()).toBeNull();
    });

    it('режим on, закрытый месяц — кэш тоже не читается и не пишется', async () => {
        const { reads, cache } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            from: '2026-06-01',
            to: '2026-06-30',
        });
        await reads.flight().get();
        expect(cache.getEnvelope).not.toHaveBeenCalled();
        expect(cache.setReady).not.toHaveBeenCalled();
    });

    it('режим on, база не готова, закрытый месяц — прежний путь целиком: кэш закрытых месяцев читается и пишется', async () => {
        const { reads, tasksOverdue, cache, lines } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            sync: null,
            from: '2026-06-01',
            to: '2026-06-30',
        });
        expect(await reads.flight().get()).toEqual(
            new Map([
                ['7', 2],
                ['8', 5],
            ]),
        );
        expect(tasksOverdue).toHaveBeenCalledTimes(1);
        expect(cache.getEnvelope).toHaveBeenCalledTimes(1);
        expect(cache.setReady).toHaveBeenCalledTimes(1);
        expect(lines()).toContainEqual(
            expect.stringContaining(
                'считаем из Битрикса — задачи портала в базу ещё не загружались',
            ),
        );
    });

    it('shadow, закрытый месяц из кэша — число людям из кэша, с базой на сейчас не сравниваем («сверки нет»)', async () => {
        const { reads, tasksOverdue, cache, lines } = setup({
            mode: REPORT_TASK_STORE_MODE.shadow,
            from: '2026-06-01',
            to: '2026-06-30',
        });
        cache.getEnvelope.mockResolvedValueOnce({
            status: 'ready',
            data: { '7': 45, '8': 0 },
            generatedAt: '2026-07-01T05:00:00.000Z',
        } as never);
        expect(await reads.flight().get()).toEqual(
            new Map([
                ['7', 45],
                ['8', 0],
            ]),
        );
        expect(tasksOverdue).not.toHaveBeenCalled();
        const checks = lines().filter(line =>
            line.startsWith('[task-store check]'),
        );
        expect(checks).toEqual([
            `[task-store check] ${DOMAIN} отчёт «Просрочено (задачи)» 2026-06-01…2026-06-30: сверки нет — число Битрикса из кэша закрытых месяцев (записано 2026-07-01T05:00:00.000Z) — «Пересчитать» сверит заново`,
        ]);
    });

    it('shadow, закрытый месяц без кэша — число Битрикса живое, сверка как обычно (и запись в кэш)', async () => {
        const { reads, cache, lines } = setup({
            mode: REPORT_TASK_STORE_MODE.shadow,
            from: '2026-06-01',
            to: '2026-06-30',
        });
        await reads.flight().get();
        expect(cache.setReady).toHaveBeenCalledTimes(1);
        expect(lines()).toContainEqual(
            expect.stringMatching(
                /^\[task-store check\] .* 2026-06-01…2026-06-30: совпало \d+, расхождений \d+/,
            ),
        );
    });

    it('режим off, закрытый месяц — как раньше: Битрикс и кэш закрытых месяцев', async () => {
        const { reads, tasksOverdue, cache, logger, syncs } = setup({
            from: '2026-06-01',
            to: '2026-06-30',
        });
        expect(await reads.flight().get()).toEqual(
            new Map([
                ['7', 2],
                ['8', 5],
            ]),
        );
        expect(tasksOverdue).toHaveBeenCalledTimes(1);
        expect(cache.getEnvelope).toHaveBeenCalledTimes(1);
        expect(cache.setReady).toHaveBeenCalledTimes(1);
        expect(syncs.find).not.toHaveBeenCalled();
        expect(logger.log).toHaveBeenCalledWith(
            expect.stringContaining('просрочки задач'),
        );
        expect(logger.log.mock.calls[0][0]).toMatch(/\(Битрикс\)$/);
    });

    it('shadow — отдаёт Битрикс, сотрудника с обрезкой Битрикса не сравнивает', async () => {
        const { reads, lines, truncated } = setup({
            mode: REPORT_TASK_STORE_MODE.shadow,
            truncated8: true,
        });
        expect(await reads.flight().get()).toEqual(
            new Map([
                ['7', 2],
                ['8', 5],
            ]),
        );
        expect(truncated.has('8:tasks_overdue')).toBe(true);
        expect(lines()).toContainEqual(
            expect.stringMatching(
                /^\[task-store check\] .* 2026-12-01…2026-12-31: совпало 1, расхождений 0, не сравнивали 1 \(Битрикс упёрся в предохранитель\); база на /,
            ),
        );
    });

    it('«Пересчитать» — дочитка на входе (refresh force); путь хранилища и путь Битрикса делят решение', async () => {
        const { reads, targets, entry } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            force: true,
        });
        const flight = reads.flight();
        await flight.start();
        await flight.get();
        expect(targets).toEqual([
            expect.objectContaining({ groupId: 89, refresh: 'force' }),
        ]);
        expect(entry.refresh).toHaveBeenCalledTimes(1);
    });

    it('группа обзвона не задана — хранилище не спрашивается, прежний путь', async () => {
        const { reads, targets, tasksOverdue } = setup({
            mode: REPORT_TASK_STORE_MODE.on,
            groupId: undefined,
        });
        await reads.flight().get();
        expect(targets).toEqual([]);
        expect(tasksOverdue).toHaveBeenCalledTimes(1);
    });
});
