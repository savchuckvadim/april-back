import type { IsoDate } from '../../shared/lib/month-segments.util';
import { assembleDigest } from '../lib/digest-assemble.util';
import {
    countDigestTasks,
    isDigestTaskPartOf,
    selectDigestTaskRows,
    sumDigestTasks,
} from '../lib/digest-tasks-counters.util';
import type {
    DigestDayPartition,
    DigestPlannedPartition,
} from '../types/digest-partition.type';
import type {
    DigestTaskRow,
    DigestTasksDay,
    DigestTasksUserPartition,
} from '../types/digest-tasks.type';

const DAY = '2026-12-11' as IsoDate;

const taskRow = (
    patch: Partial<DigestTaskRow> & { id: number },
): DigestTaskRow => ({
    title: `Задача ${patch.id}`,
    responsibleId: 42,
    createdAt: null,
    deadlineNow: null,
    deadlineAtStart: null,
    closedAt: null,
    closed: false,
    morning: false,
    morningNight: false,
    ever: false,
    everKind: null,
    movedAway: false,
    now: false,
    nowKind: null,
    closedInDay: false,
    closedKind: null,
    crm: [],
    ...patch,
});

const partitionOf = (
    userId: number,
    rows: DigestTaskRow[],
    morningKnown = true,
): DigestTasksUserPartition => ({
    date: DAY,
    userId,
    dayStart: '2026-12-11T06:00:00.000Z',
    morningKnown,
    rows,
    historyMissing: 0,
    pagesTruncated: false,
    truncated: false,
    computedAt: '2026-12-12T07:00:00.000Z',
});

/** Корчагина 11.12 в миниатюре: с утра, массовая раздача, перенос, закрытие завала. */
const ROWS: DigestTaskRow[] = [
    taskRow({
        id: 1,
        morning: true,
        ever: true,
        everKind: 'morning',
        now: true,
        nowKind: 'closedInDay',
        closedInDay: true,
        closedKind: 'inDay',
    }),
    taskRow({
        id: 2,
        morning: true,
        morningNight: true,
        ever: true,
        everKind: 'morning',
        movedAway: true,
    }),
    taskRow({
        id: 3,
        ever: true,
        everKind: 'addedCreated',
        now: true,
        nowKind: 'open',
    }),
    taskRow({ id: 4, closedInDay: true, closedKind: 'overdue' }),
];

describe('числа задач дня и список за числом', () => {
    it('числа сотрудника из строк партиции', () => {
        expect(countDigestTasks(partitionOf(42, ROWS))).toEqual({
            morning: { total: 2, night: 1 },
            ever: {
                total: 3,
                morning: 2,
                addedCreated: 1,
                addedMovedIn: 0,
                beforeStart: 0,
                movedAway: 1,
            },
            now: { total: 2, closedInDay: 1, closedLater: 0, open: 1 },
            closed: {
                total: 2,
                inDay: 1,
                overdue: 1,
                future: 0,
                noDeadline: 0,
            },
        });
    });

    it('«С утра» до начала рабочего дня — null; в сводке null, если не определено хоть у одного', () => {
        expect(
            countDigestTasks(partitionOf(42, ROWS, false)).morning,
        ).toBeNull();
        expect(
            sumDigestTasks([partitionOf(42, ROWS), partitionOf(7, [], false)])
                .morning,
        ).toBeNull();
        expect(
            sumDigestTasks([partitionOf(42, ROWS), partitionOf(7, ROWS)]).ever
                .total,
        ).toBe(6);
    });

    it('список за числом — те же правила: колонка и разбивка', () => {
        expect(selectDigestTaskRows(ROWS, 'ever').map(row => row.id)).toEqual([
            1, 2, 3,
        ]);
        expect(
            selectDigestTaskRows(ROWS, 'ever', 'ever:addedCreated').map(
                row => row.id,
            ),
        ).toEqual([3]);
        expect(
            selectDigestTaskRows(ROWS, 'closed', 'closed:overdue').map(
                row => row.id,
            ),
        ).toEqual([4]);
        expect(
            selectDigestTaskRows(ROWS, 'morning', 'morning:night').map(
                row => row.id,
            ),
        ).toEqual([2]);
    });

    it('разбивка относится к своей колонке', () => {
        expect(isDigestTaskPartOf('ever', 'ever:movedAway')).toBe(true);
        expect(isDigestTaskPartOf('closed', 'ever:movedAway')).toBe(false);
    });
});

describe('assembleDigest: задачи дня', () => {
    const day: DigestDayPartition = {
        date: DAY,
        byUser: {},
        usersCount: 0,
        elements: 0,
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
    const assemble = (
        tasks: DigestTasksDay | null,
        meta?: Parameters<typeof assembleDigest>[0]['tasksMeta'],
    ) =>
        assembleDigest({
            date: DAY,
            departament: [
                { ID: '42', NAME: 'Анна', LAST_NAME: 'К' },
                { ID: '43', NAME: 'Ольга', LAST_NAME: 'Л' },
            ],
            day,
            planned,
            calls: null,
            presentations: null,
            overdue: null,
            tasks,
            tasksMeta: meta,
            catalog: { types: [], actions: [], noresultReasons: [] },
            listId: '55',
            warnings: [],
            generatedAt: '',
            sections: {
                tasks: tasks ? 'ready' : 'off',
                presentations: 'failed',
            },
        });

    it('у сотрудника — его числа, в сводке — сумма по всем ответственным дня', () => {
        const meta = {
            enabled: true,
            dayStart: '2026-12-11T06:00:00.000Z',
            computedAt: '2026-12-12T07:00:00.000Z',
            truncated: false,
        };
        const report = assemble(
            {
                byUser: {
                    '42': partitionOf(42, ROWS),
                    '7': partitionOf(7, [ROWS[2]]),
                },
                dayStart: meta.dayStart,
                computedAt: meta.computedAt,
                truncated: false,
            },
            meta,
        );

        expect(report.employees[0].tasks?.ever.total).toBe(3);
        // Партиции сотрудника 43 нет — задач по нему не считали.
        expect(report.employees[1].tasks).toBeNull();
        expect(report.summary.tasks?.ever.total).toBe(4);
        expect(report.summary.tasks?.ever.addedCreated).toBe(2);
        expect(report.tasksMeta).toEqual(meta);
    });

    it('задачи не считались — null у всех и метаданные «выключено»', () => {
        const report = assemble(null);

        expect(report.employees.map(employee => employee.tasks)).toEqual([
            null,
            null,
        ]);
        expect(report.summary.tasks).toBeNull();
        expect(report.tasksMeta).toEqual({
            enabled: false,
            dayStart: null,
            computedAt: null,
            truncated: false,
        });
    });
});
