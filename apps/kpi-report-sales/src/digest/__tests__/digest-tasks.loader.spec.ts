import { Logger } from '@nestjs/common';
import { REPORT_TASK_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import { KPI_TASK_STORE_REFRESH } from '../../task-store/source';
import { kpiTaskFactRowOf } from '../../task-store/lib/task-store-row.mapper';
import { taskStoreFixture } from '../../task-store/source/__tests__/task-store-source.fixture';
import type { DigestTasksStats } from '../types/digest-timings.type';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import type { DigestCacheEntry } from '../cache/digest-partition-cache.service';
import { countDigestTasks } from '../lib/digest-tasks-counters.util';
import type { DigestTasksUserPartition } from '../types/digest-tasks.type';
import {
    digestTaskRanges,
    DigestTasksLoader,
    type DigestTasksPortal,
} from '../use-cases/digest-tasks.loader';
import { boundsOf, msk, sec, TZ } from './digest-tasks.fixture';

const DAY = '2026-12-11' as IsoDate;
const PAST_NOW = new Date('2026-12-12T10:00:00+03:00');
const PORTAL: DigestTasksPortal = {
    domain: 'garantservisvoronezh.bitrix24.ru',
    timezone: TZ,
    taskGroupId: 89,
};
const OPTIONS = { now: PAST_NOW, force: false, dayStartHour: 9 };

/** Строка tasks.task.list (camelCase, как в batch-ответе). */
const row = (p: {
    id: number;
    created: string;
    changed?: string;
    deadline?: string | null;
    closed?: string;
}): Record<string, unknown> => ({
    id: String(p.id),
    title: `Задача ${p.id}`,
    createdDate: `${p.created}+03:00`,
    changedDate: `${p.changed ?? p.created}+03:00`,
    deadline: p.deadline ? `${p.deadline}+03:00` : null,
    closedDate: p.closed ? `${p.closed}+03:00` : null,
    realStatus: p.closed ? '5' : '2',
    ufCrmTask: ['CO_15'],
});

const historyEntry = (at: string, from: string, to: string, id: number) => ({
    id,
    createdDate: `${at}+03:00`,
    field: 'DEADLINE',
    value: { from, to },
});

/**
 * День сотрудника 42 (11.12): 829633 перенесена в день в 09:34; ночная
 * заявка 03:36 со сроком 10:00 (не менялась); 817903 закрыта 26.11 со
 * сроком 11.12; старая просроченная закрыта в день; задача со сроком 11.12
 * 12:00 перенесена в 11:00 на завтра.
 */
const TASKS: Record<string, Record<string, unknown>[]> = {
    tasks_user_42_0: [
        row({
            id: 829633,
            created: '2026-12-04T12:51:03',
            changed: '2026-12-11T09:34:03',
            deadline: '2026-12-11T15:00:00',
        }),
        row({
            id: 900001,
            created: '2026-12-11T03:36:00',
            deadline: '2026-12-11T10:00:00',
        }),
        row({
            id: 817903,
            created: '2026-11-20T10:00:00',
            changed: '2026-11-26T15:00:00',
            deadline: '2026-12-11T12:00:00',
            closed: '2026-11-26T15:00:00',
        }),
    ],
    tasks_user_42_q1_0: [
        row({
            id: 700001,
            created: '2026-09-01T10:00:00',
            changed: '2026-12-11T16:00:00',
            deadline: '2026-09-19T12:00:00',
            closed: '2026-12-11T16:00:00',
        }),
    ],
    tasks_user_42_q2_0: [
        row({
            id: 900002,
            created: '2026-12-10T15:00:00',
            changed: '2026-12-11T11:00:00',
            deadline: '2026-12-12T12:00:00',
        }),
    ],
};

const HISTORIES: Record<number, unknown[]> = {
    829633: [
        historyEntry('2026-12-11T09:34:03', '1796904000', '1796990400', 4),
        historyEntry('2026-12-10T10:56:03', '1796381460', '1796904000', 3),
    ],
    900002: [
        historyEntry(
            '2026-12-11T11:00:00',
            sec('2026-12-11T12:00:00'),
            sec('2026-12-12T12:00:00'),
            7,
        ),
    ],
};

function createBitrix(fail = false) {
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
        if (fail) return Promise.reject(new Error('QUERY_LIMIT_EXCEEDED'));
        const result: Record<string, unknown> = {};
        for (const key of pending.splice(0)) {
            result[key] = key.startsWith('hist_')
                ? { list: HISTORIES[Number(key.split('_')[1])] ?? [] }
                : { tasks: TASKS[key] ?? [] };
        }
        return Promise.resolve([
            { result, result_error: {}, result_total: {}, result_next: {} },
        ] as unknown as IBitrixBatchResponseResult[]);
    });
    return {
        bitrix: {
            batch: { task: { getList, historyList } },
            api: { callBatchWithConcurrency },
        },
        getList,
        historyList,
    };
}

function createCache() {
    const store = new Map<string, unknown>();
    return {
        store,
        getMany: jest.fn((_domain: string, keys: readonly string[]) =>
            Promise.resolve(keys.map(key => store.get(key) ?? null)),
        ),
        setMany: jest.fn(
            (_domain: string, entries: readonly DigestCacheEntry[]) => {
                for (const entry of entries) store.set(entry.key, entry.data);
                return Promise.resolve();
            },
        ),
    };
}

/** Записи партиций задач дня (история пишется отдельными записями). */
const tasksEntries = (
    cache: ReturnType<typeof createCache>,
): DigestCacheEntry[] =>
    cache.setMany.mock.calls
        .flatMap(call => [...call[1]])
        .filter(entry => entry.group === 'tasks');

const loaderOf = (
    mocks: ReturnType<typeof createBitrix>,
    cache: ReturnType<typeof createCache>,
    portal: DigestTasksPortal = PORTAL,
) =>
    new DigestTasksLoader(
        mocks.bitrix,
        () => portal,
        cache as never,
        new Logger('test'),
    );

describe('кандидаты дня', () => {
    it('прошедший день: срок в дне, закрытые в дне, открытые «уехавшие», закрытые позже «уехавшие»', () => {
        const bounds = boundsOf(DAY, '2026-12-12T10:00:00');
        const d0 = new Date(bounds.d0).toISOString();
        const d1 = new Date(bounds.d1).toISOString();

        expect(digestTaskRanges(bounds)).toEqual([
            { deadlineFrom: d0, deadlineTo: d1, createdTo: d1 },
            { closedFrom: d0, closedTo: d1 },
            {
                openOnly: true,
                deadlineFrom: d1,
                changedFrom: d0,
                createdTo: d1,
            },
            { closedFrom: d1, deadlineFrom: d1, createdTo: d1 },
        ]);
        expect(d0).toBe('2026-12-10T21:00:00.000Z');
    });

    it('сегодня: закрытых после дня ещё нет — без четвёртой выборки', () => {
        expect(
            digestTaskRanges(boundsOf(DAY, '2026-12-11T15:00:00')),
        ).toHaveLength(3);
    });
});

describe('DigestTasksLoader', () => {
    it('режим on — партиция из базы: те же строки и числа, что из Битрикса (без текстов), список задач в Битрикс не ходит', async () => {
        const portal = { ...PORTAL, taskGroupId: 89 };
        const fromBitrix = await loaderOf(createBitrix(), createCache()).load(
            portal,
            DAY,
            [42],
            OPTIONS,
        );
        const store = taskStoreFixture({
            mode: REPORT_TASK_STORE_MODE.on,
            rows: Object.values(TASKS)
                .flat()
                .flatMap(raw => {
                    const fact = kpiTaskFactRowOf(
                        { ...raw, groupId: '89', responsibleId: '42' },
                        TZ,
                    );
                    return fact ? [fact] : [];
                }),
        });
        const mocks = createBitrix();
        const stats: DigestTasksStats = { tasks: 0, history: 0 };
        const fromStore = await new DigestTasksLoader(
            mocks.bitrix,
            () => PORTAL,
            createCache() as never,
            new Logger('test'),
            undefined,
            store.source.begin({
                domain: PORTAL.domain,
                groupId: 89,
                refresh: KPI_TASK_STORE_REFRESH.auto,
                now: PAST_NOW,
            }),
        ).load(portal, DAY, [42], { ...OPTIONS, stats });

        const bitrixPartition = fromBitrix.byUser['42'];
        const storePartition = fromStore.byUser['42'];
        expect(storePartition.rows).toEqual(
            bitrixPartition.rows.map(row => ({ ...row, title: '', crm: [] })),
        );
        expect(countDigestTasks(storePartition)).toEqual(
            countDigestTasks(bitrixPartition),
        );
        expect(storePartition.textless).toBe(true);
        expect(bitrixPartition.textless).toBeUndefined();
        expect(mocks.getList).not.toHaveBeenCalled();
        expect(stats).toMatchObject({ tasks: 5, source: 'база' });
    });

    it('сборка: выборки одним проходом, история только тем, кто менялся в день, партиция в кэш', async () => {
        const mocks = createBitrix();
        const cache = createCache();

        const day = await loaderOf(mocks, cache).load(
            { ...PORTAL, taskGroupId: 89 },
            DAY,
            [42],
            OPTIONS,
        );

        // Четыре выборки — одним батчем, фильтры группы и ответственного.
        expect(mocks.getList.mock.calls.map(call => call[0])).toEqual([
            'tasks_user_42_0',
            'tasks_user_42_q1_0',
            'tasks_user_42_q2_0',
            'tasks_user_42_q3_0',
        ]);
        expect(mocks.getList.mock.calls[1][1]).toEqual({
            RESPONSIBLE_ID: '42',
            GROUP_ID: 89,
            '>=CLOSED_DATE': '2026-12-10T21:00:00.000Z',
            '<CLOSED_DATE': '2026-12-11T21:00:00.000Z',
            '>ID': 0,
        });
        // История — 829633 и перенесённая на завтра; ночная (не менялась),
        // старая просроченная и закрытая до дня — без истории.
        expect(
            mocks.historyList.mock.calls.map(call => call[1].taskId).sort(),
        ).toEqual([829633, 900002]);

        const partition = day.byUser['42'];
        expect(partition.rows.map(item => item.id)).toEqual([
            700001, 900001, 829633, 900002,
        ]);
        expect(countDigestTasks(partition)).toEqual({
            morning: { total: 2, night: 1 },
            ever: {
                total: 3,
                morning: 2,
                addedCreated: 0,
                addedMovedIn: 1,
                beforeStart: 0,
                movedAway: 1,
            },
            now: { total: 2, closedInDay: 0, closedLater: 0, open: 2 },
            closed: {
                total: 1,
                inDay: 0,
                overdue: 1,
                future: 0,
                noDeadline: 0,
            },
        });
        expect(day.dayStart).toBe(
            new Date(msk('2026-12-11T09:00:00')).toISOString(),
        );
        expect(day.truncated).toBe(false);

        const entry = tasksEntries(cache)[0];
        expect(entry).toMatchObject({
            key: 'v1:tasks:2026-12-11:42',
            ttlSeconds: 30 * 24 * 60 * 60,
            group: 'tasks',
        });
    });

    it('повтор — из кэша партиций без Битрикса; forceRefresh перечитывает задачи, историю берёт из кэша', async () => {
        const mocks = createBitrix();
        const cache = createCache();
        const loader = loaderOf(mocks, cache);
        const portal = { ...PORTAL, taskGroupId: 89 };
        await loader.load(portal, DAY, [42], OPTIONS);
        mocks.getList.mockClear();
        mocks.historyList.mockClear();

        await loader.load(portal, DAY, [42], OPTIONS);
        expect(mocks.getList).not.toHaveBeenCalled();

        await loader.load(portal, DAY, [42], { ...OPTIONS, force: true });
        expect(mocks.getList).toHaveBeenCalledTimes(4);
        expect(mocks.historyList).not.toHaveBeenCalled();
    });

    it('счётчики замера: задач прочитано из Битрикса и вызовов истории; из кэша — ноль', async () => {
        const mocks = createBitrix();
        const cache = createCache();
        const loader = loaderOf(mocks, cache);
        const portal = { ...PORTAL, taskGroupId: 89 };

        const built = { tasks: 0, history: 0 };
        await loader.load(portal, DAY, [42], { ...OPTIONS, stats: built });
        expect(built).toEqual({ tasks: 5, history: 2, source: 'Битрикс' });

        const cached = { tasks: 0, history: 0 };
        await loader.load(portal, DAY, [42], { ...OPTIONS, stats: cached });
        expect(cached).toEqual({ tasks: 0, history: 0 });
    });

    it('сегодняшний день — партиция на 5 минут', async () => {
        const mocks = createBitrix();
        const cache = createCache();

        await loaderOf(mocks, cache).load(
            { ...PORTAL, taskGroupId: 89 },
            DAY,
            [42],
            {
                ...OPTIONS,
                now: new Date('2026-12-11T15:00:00+03:00'),
            },
        );

        expect(tasksEntries(cache)[0].ttlSeconds).toBe(300);
    });

    it('группа обзвона у портала не задана — в Битрикс не ходим, null', async () => {
        const mocks = createBitrix();
        const warnings: string[] = [];

        const day = await loaderOf(mocks, createCache(), {
            ...PORTAL,
            taskGroupId: undefined,
        }).loadForDay(DAY, [42], OPTIONS, warnings);

        expect(day).toBeNull();
        expect(mocks.getList).not.toHaveBeenCalled();
        expect(warnings).toEqual([]);
    });

    it('Битрикс недоступен — предупреждение и null, дайджест не падает', async () => {
        const warnings: string[] = [];

        const day = await loaderOf(
            createBitrix(true),
            createCache(),
        ).loadForDay(DAY, [42], OPTIONS, warnings);

        expect(day).toBeNull();
        expect(warnings[0]).toContain('Задачи дня недоступны');
        expect(warnings[0]).toContain('QUERY_LIMIT_EXCEEDED');
    });

    it('обрезанная партиция (история не дочитана) — предупреждение в дайджесте и короткий TTL', async () => {
        const mocks = createBitrix();
        const cache = createCache();
        const partition: DigestTasksUserPartition = {
            date: DAY,
            userId: 7,
            dayStart: '2026-12-11T06:00:00.000Z',
            morningKnown: true,
            rows: [],
            historyMissing: 3,
            pagesTruncated: false,
            truncated: true,
            computedAt: '2026-12-12T07:00:00.000Z',
        };
        cache.store.set('v1:tasks:2026-12-11:7', partition);
        const warnings: string[] = [];

        const day = await loaderOf(mocks, cache).loadForDay(
            DAY,
            [7],
            OPTIONS,
            warnings,
        );

        expect(day?.truncated).toBe(true);
        expect(warnings).toEqual([
            expect.stringContaining('История задач прочитана не полностью'),
        ]);
    });
});
