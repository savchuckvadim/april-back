import { Logger } from '@nestjs/common';
import { REPORT_TASK_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { ITaskFilter } from '@/modules/bitrix/domain/tasks/task/interface/task.interface';
import type { KpiTasksBitrix } from '../../report';
import { KPI_TASK_STORE_REFRESH } from '../../task-store/source';
import { kpiTaskFactRowOf } from '../../task-store/lib/task-store-row.mapper';
import { taskStoreFixture } from '../../task-store/source/__tests__/task-store-source.fixture';
import type { DigestTaskCandidate } from '../types/digest-tasks.type';
import {
    DigestTaskCandidatesReader,
    digestFactRanges,
    digestTaskRanges,
} from '../use-cases/digest-task-candidates.reader';
import { boundsOf, TZ } from './digest-tasks.fixture';

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const DAY = '2026-12-11';
const PORTAL = { domain: DOMAIN, timezone: TZ, taskGroupId: 89 };
const CLOSED = ['4', '5'];

type RawTask = Record<string, string | null>;

/** Задача Битрикса (camelCase, московское смещение). */
const task = (id: number, patch: RawTask = {}): RawTask => ({
    id: String(id),
    groupId: '89',
    responsibleId: '42',
    realStatus: '2',
    title: `Задача ${id}`,
    createdDate: '2026-12-01T10:00:00+03:00',
    deadline: null,
    closedDate: null,
    changedDate: '2026-12-01T10:00:00+03:00',
    ...patch,
});

/** По одной задаче на каждую выборку дня и мимо каждой. */
const TASKS: RawTask[] = [
    // Q1: срок в дне.
    task(1, { deadline: '2026-12-11T15:00:00+03:00' }),
    // Q1 мимо: срок в дне, но создана после дня.
    task(2, {
        deadline: '2026-12-11T15:00:00+03:00',
        createdDate: '2026-12-12T08:00:00+03:00',
        changedDate: '2026-12-12T08:00:00+03:00',
    }),
    // Q2a: закрыта в дне (срок раньше дня).
    task(3, {
        realStatus: '5',
        deadline: '2026-12-05T15:00:00+03:00',
        closedDate: '2026-12-11T12:00:00+03:00',
        changedDate: '2026-12-11T12:00:00+03:00',
    }),
    // Q3: открыта, срок после дня, изменена в дне.
    task(4, {
        deadline: '2026-12-15T15:00:00+03:00',
        changedDate: '2026-12-11T10:00:00+03:00',
    }),
    // Q3 мимо: изменена до дня.
    task(5, { deadline: '2026-12-15T15:00:00+03:00' }),
    // Q2b (только прошедший день): закрыта после дня, срок после дня.
    task(6, {
        realStatus: '5',
        deadline: '2026-12-14T15:00:00+03:00',
        closedDate: '2026-12-12T08:00:00+03:00',
        changedDate: '2026-12-12T08:00:00+03:00',
    }),
    // Чужая группа.
    task(7, { groupId: '41', deadline: '2026-12-11T15:00:00+03:00' }),
    // Другой сотрудник, Q1.
    task(8, { responsibleId: '43', deadline: '2026-12-11T16:00:00+03:00' }),
    // Без срока, изменена в дне — мимо Q3.
    task(9, { changedDate: '2026-12-11T10:00:00+03:00' }),
    // Переоткрыта, дата закрытия в дне осталась — Q2a (без условия статуса).
    task(10, {
        deadline: '2026-12-08T15:00:00+03:00',
        closedDate: '2026-12-11T11:00:00+03:00',
        changedDate: '2026-12-11T13:00:00+03:00',
    }),
];

const at = (raw: string | null): number | null =>
    raw === null ? null : Date.parse(raw);

/** Фильтр `tasks.task.list` в памяти (как его понимает Битрикс). */
function matches(row: RawTask, filter: ITaskFilter): boolean {
    const moment = (field: string): number | null => at(row[field]);
    const checks: [
        string,
        string,
        (value: number, bound: number) => boolean,
    ][] = [
        ['>=DEADLINE', 'deadline', (v, b) => v >= b],
        ['<DEADLINE', 'deadline', (v, b) => v < b],
        ['<CREATED_DATE', 'createdDate', (v, b) => v < b],
        ['>=CLOSED_DATE', 'closedDate', (v, b) => v >= b],
        ['<CLOSED_DATE', 'closedDate', (v, b) => v < b],
        ['>=CHANGED_DATE', 'changedDate', (v, b) => v >= b],
    ];
    for (const [key, field, rule] of checks) {
        const bound: unknown = filter[key];
        if (typeof bound !== 'string') continue;
        const value = moment(field);
        if (value === null || !rule(value, Date.parse(bound))) return false;
    }
    if (filter['!REAL_STATUS'] && CLOSED.includes(String(row.realStatus))) {
        return false;
    }
    return (
        row.responsibleId === String(filter['RESPONSIBLE_ID']) &&
        row.groupId === String(filter['GROUP_ID']) &&
        Number(row.id) > Number(filter['>ID'] ?? 0)
    );
}

/** Битрикс задач в памяти: страница 50 по возрастанию id. */
function bitrixOf(rows: readonly RawTask[]): KpiTasksBitrix {
    const pending = new Map<string, ITaskFilter>();
    return {
        batch: {
            task: {
                getList: (key: string, filter?: ITaskFilter) => {
                    pending.set(key, filter ?? {});
                },
            },
        },
        api: {
            callBatchWithConcurrency: () => {
                const result: Record<string, unknown> = {};
                for (const [key, filter] of pending) {
                    result[key] = {
                        tasks: rows
                            .filter(row => matches(row, filter))
                            .slice(0, 50),
                    };
                }
                pending.clear();
                return Promise.resolve([
                    {
                        result,
                        result_error: {},
                        result_total: {},
                        result_next: {},
                    },
                ] as unknown as IBitrixBatchResponseResult[]);
            },
        },
    };
}

/** Кандидат без текстов (их в базе нет) — для сравнения двух путей. */
const withoutTexts = (byUser: Map<number, DigestTaskCandidate[]>) =>
    new Map(
        [...byUser].map(([userId, tasks]) => [
            userId,
            tasks
                .map(candidate => ({
                    id: candidate.id,
                    responsibleId: candidate.responsibleId,
                    createdAt: candidate.createdAt,
                    changedAt: candidate.changedAt,
                    deadlineAt: candidate.deadlineAt,
                    closedAt: candidate.closedAt,
                    closed: candidate.closed,
                }))
                .sort((a, b) => a.id - b.id),
        ]),
    );

const readBoth = async (now: string) => {
    const bounds = boundsOf(DAY, now);
    const logger = new Logger('test');
    const fromBitrix = await new DigestTaskCandidatesReader(
        bitrixOf(TASKS),
        logger,
    ).read(PORTAL, bounds, [42, 43]);
    const store = taskStoreFixture({
        mode: REPORT_TASK_STORE_MODE.on,
        rows: TASKS.flatMap(row => {
            const fact = kpiTaskFactRowOf(row, TZ);
            return fact ? [fact] : [];
        }),
    });
    const fromStore = await new DigestTaskCandidatesReader(
        bitrixOf([]),
        logger,
        store.source.begin({
            domain: DOMAIN,
            groupId: 89,
            refresh: KPI_TASK_STORE_REFRESH.auto,
            now: new Date('2026-12-23T07:00:00Z'),
        }),
    ).read(PORTAL, bounds, [42, 43]);
    return { bounds, fromBitrix, fromStore };
};

const idsOf = (byUser: Map<number, DigestTaskCandidate[]>, userId: number) =>
    (byUser.get(userId) ?? [])
        .map(candidate => candidate.id)
        .sort((a, b) => a - b);

describe('кандидаты задач дня: база = Битрикс на одной фикстуре', () => {
    it('прошедший день — четыре выборки: те же задачи и те же поля (кроме текстов)', async () => {
        const { fromBitrix, fromStore } = await readBoth('2026-12-12T10:00:00');
        expect(idsOf(fromBitrix.byUser, 42)).toEqual([1, 3, 4, 6, 10]);
        expect(idsOf(fromBitrix.byUser, 43)).toEqual([8]);
        expect(withoutTexts(fromStore.byUser)).toEqual(
            withoutTexts(fromBitrix.byUser),
        );
        expect(fromStore).toMatchObject({
            textless: true,
            truncatedUserIds: [],
            source: 'база',
        });
        expect(fromBitrix).toMatchObject({
            textless: false,
            source: 'Битрикс',
        });
        // В базе текстов нет — пустые, их дочитывает список за числом.
        expect(fromStore.byUser.get(42)?.[0]).toMatchObject({
            title: '',
            crm: [],
        });
    });

    it('сегодня — без четвёртой выборки (закрытых после дня ещё нет)', async () => {
        const { fromBitrix, fromStore } = await readBoth('2026-12-11T15:00:00');
        expect(idsOf(fromBitrix.byUser, 42)).toEqual([1, 3, 4, 10]);
        expect(withoutTexts(fromStore.byUser)).toEqual(
            withoutTexts(fromBitrix.byUser),
        );
    });

    it.each([0, 1, 2, 3])(
        'выборка %i отдельно: база = Битрикс',
        async index => {
            const bounds = boundsOf(DAY, '2026-12-12T10:00:00');
            const range = digestTaskRanges(bounds)[index];
            const factRange = digestFactRanges(bounds)[index];
            const bitrixIds = TASKS.filter(row =>
                [42, 43].some(userId =>
                    matches(row, {
                        RESPONSIBLE_ID: String(userId),
                        GROUP_ID: 89,
                        ...(range.deadlineFrom
                            ? { '>=DEADLINE': range.deadlineFrom }
                            : {}),
                        ...(range.deadlineTo
                            ? { '<DEADLINE': range.deadlineTo }
                            : {}),
                        ...(range.createdTo
                            ? { '<CREATED_DATE': range.createdTo }
                            : {}),
                        ...(range.closedFrom
                            ? { '>=CLOSED_DATE': range.closedFrom }
                            : {}),
                        ...(range.closedTo
                            ? { '<CLOSED_DATE': range.closedTo }
                            : {}),
                        ...(range.changedFrom
                            ? { '>=CHANGED_DATE': range.changedFrom }
                            : {}),
                        ...(range.openOnly ? { '!REAL_STATUS': CLOSED } : {}),
                    }),
                ),
            ).map(row => Number(row.id));
            const store = taskStoreFixture({
                mode: REPORT_TASK_STORE_MODE.on,
                rows: TASKS.flatMap(row => {
                    const fact = kpiTaskFactRowOf(row, TZ);
                    return fact ? [fact] : [];
                }),
            });
            const storeIds = (
                await store.source
                    .begin({
                        domain: DOMAIN,
                        groupId: 89,
                        refresh: KPI_TASK_STORE_REFRESH.auto,
                        now: new Date('2026-12-23T07:00:00Z'),
                    })
                    .compute('дайджест: задачи дня', {
                        period: DAY,
                        bitrix: () => Promise.resolve([] as number[]),
                        store: async reads =>
                            (await reads.rows([42, 43], [factRange])).map(
                                row => row.taskId,
                            ),
                    })
            ).value;
            expect(storeIds).toEqual(bitrixIds);
            expect(storeIds.length).toBeGreaterThan(0);
        },
    );

    it('shadow — отдаёт Битрикс и сверяет состав по сотрудникам', async () => {
        const bounds = boundsOf(DAY, '2026-12-12T10:00:00');
        const store = taskStoreFixture({
            mode: REPORT_TASK_STORE_MODE.shadow,
            // В базе нет задачи 4 — расхождение у сотрудника 42.
            rows: TASKS.filter(row => row.id !== '4').flatMap(row => {
                const fact = kpiTaskFactRowOf(row, TZ);
                return fact ? [fact] : [];
            }),
        });
        const found = await new DigestTaskCandidatesReader(
            bitrixOf(TASKS),
            new Logger('test'),
            store.source.begin({
                domain: DOMAIN,
                groupId: 89,
                refresh: KPI_TASK_STORE_REFRESH.auto,
                now: new Date('2026-12-23T07:00:00Z'),
            }),
        ).read(PORTAL, bounds, [42, 43]);
        expect(found.source).toBe('Битрикс');
        expect(store.lines()).toEqual([
            expect.stringMatching(
                /^\[task-store check\] .* дайджест: задачи дня 2026-12-11: совпало 1, расхождений 1, пример: сотрудник 42 — Битрикс 5 → база 4 \(не совпали задачи 4\); база на /,
            ),
        ]);
    });
});
