import { Logger } from '@nestjs/common';
import { ETimeZone } from '@lib/shared/lib/date';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import type { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import { assembleDigest } from '../lib/digest-assemble.util';
import type {
    DigestDayPartition,
    DigestPlannedPartition,
} from '../types/digest-partition.type';
import {
    DigestOverdueTasksLoader,
    type DigestOverduePortal,
} from '../use-cases/digest-overdue-tasks.loader';

const NOW = new Date(2026, 11, 10, 12, 0, 0);
const TODAY = '2026-12-10' as IsoDate;
const PORTAL: DigestOverduePortal = {
    domain: 'a.bitrix24.ru',
    timezone: ETimeZone.EUROPE_MOSCOW,
    taskGroupId: 41,
};

/** Битрикс: на команду сотрудника — его задачи (открытые, срок прошёл или нет). */
function createLoader(
    tasks: Record<string, unknown[]>,
    fail = false,
    portal: DigestOverduePortal = PORTAL,
) {
    const pending: string[] = [];
    const getList = jest.fn<void, [string, Record<string, unknown>]>(key => {
        pending.push(key);
    });
    const callBatchWithConcurrency = jest.fn(() => {
        if (fail) return Promise.reject(new Error('лимит Битрикса'));
        const result: Record<string, unknown> = {};
        for (const key of pending.splice(0)) {
            result[key] = { tasks: tasks[key] ?? [] };
        }
        return Promise.resolve([
            { result, result_total: {}, result_error: {} },
        ] as unknown as IBitrixBatchResponseResult[]);
    });
    const store = new Map<string, unknown>();
    const partitions = {
        get: jest.fn((_domain: string, key: string) =>
            Promise.resolve(store.get(key) ?? null),
        ),
        set: jest.fn((_domain: string, key: string, data: unknown) => {
            store.set(key, data);
            return Promise.resolve();
        }),
    };
    const loader = new DigestOverdueTasksLoader(
        { batch: { task: { getList } }, api: { callBatchWithConcurrency } },
        () => portal,
        partitions as unknown as DigestPartitionCacheService,
        new Logger('test'),
    );
    return { loader, getList, partitions };
}

const PAST = new Date(2026, 11, 9, 18, 0, 0).toISOString();

describe('DigestOverdueTasksLoader: «просрочено сейчас»', () => {
    it('не сегодняшний день — ни одного запроса, снимка нет', async () => {
        const { loader, getList } = createLoader({});
        const warnings: string[] = [];

        await expect(
            loader.loadForDay(
                '2026-12-09' as IsoDate,
                [1],
                { now: NOW, force: false },
                warnings,
            ),
        ).resolves.toBeNull();
        expect(getList).not.toHaveBeenCalled();
    });

    it('сегодня: открытые задачи группы обзвона со сроком раньше «сейчас», по сотрудникам; кэш короткий', async () => {
        const { loader, getList, partitions } = createLoader({
            tasks_user_1_0: [
                { id: '1', deadline: PAST, realStatus: '2' },
                { id: '2', deadline: PAST, realStatus: '3' },
            ],
            tasks_user_2_0: [],
        });

        const snapshot = await loader.loadForDay(
            TODAY,
            [1, 2],
            { now: NOW, force: false },
            [],
        );

        expect(snapshot?.byUser).toEqual({ '1': 2 });
        expect(getList.mock.calls[0][1]).toEqual({
            RESPONSIBLE_ID: '1',
            GROUP_ID: 41,
            '<DEADLINE': NOW.toISOString(),
            '!REAL_STATUS': ['4', '5'],
            '>ID': 0,
        });
        expect(partitions.set).toHaveBeenCalledWith(
            PORTAL.domain,
            'v1:overdue:1_2',
            snapshot,
            120,
            'overdue',
        );

        // Повтор в пределах TTL — из кэша, без Битрикса.
        await loader.loadForDay(TODAY, [2, 1], { now: NOW, force: false }, []);
        expect(getList).toHaveBeenCalledTimes(2);
    });

    it('группа обзвона у портала не задана — в Битрикс не ходим, нули', async () => {
        const { loader, getList, partitions } = createLoader({}, false, {
            ...PORTAL,
            taskGroupId: undefined,
        });
        const warnings: string[] = [];

        await expect(
            loader.loadForDay(TODAY, [1], { now: NOW, force: true }, warnings),
        ).resolves.toBeNull();
        expect(getList).not.toHaveBeenCalled();
        expect(partitions.set).not.toHaveBeenCalled();
    });

    it('задачи недоступны — предупреждение и нули, дайджест не падает', async () => {
        const { loader } = createLoader({}, true);
        const warnings: string[] = [];

        await expect(
            loader.loadForDay(TODAY, [1], { now: NOW, force: true }, warnings),
        ).resolves.toBeNull();
        expect(warnings[0]).toContain('Просроченные задачи недоступны');
    });
});

describe('assembleDigest: «просрочено» из снимка задач', () => {
    const day: DigestDayPartition = {
        date: TODAY,
        byUser: {},
        usersCount: 0,
        elements: 0,
        truncated: false,
        builtAt: '',
    };
    const planned: DigestPlannedPartition = {
        date: TODAY,
        byUser: {},
        elements: 0,
        truncated: false,
        builtAt: '',
    };
    const assemble = (overdue: { byUser: Record<string, number> } | null) =>
        assembleDigest({
            date: TODAY,
            departament: [
                { ID: '1', NAME: 'Иван', LAST_NAME: 'И' },
                { ID: '2', NAME: 'Пётр', LAST_NAME: 'П' },
            ],
            day,
            planned,
            calls: null,
            presentations: null,
            overdue: overdue && { ...overdue, builtAt: '' },
            catalog: { types: [], actions: [] } as never,
            listId: '55',
            warnings: [],
            generatedAt: '',
        });

    it('по сотрудникам и в сводке; по типам не делится', () => {
        const report = assemble({ byUser: { '1': 3, '9': 2 } });

        expect(report.employees.map(item => item.expired)).toEqual([
            { total: 3, byType: {} },
            { total: 0, byType: {} },
        ]);
        expect(report.summary.totals.expired).toEqual({
            total: 5,
            byType: {},
        });
    });

    it('снимка нет — нули', () => {
        const report = assemble(null);
        expect(report.summary.totals.expired.total).toBe(0);
        expect(report.employees[0].expired.total).toBe(0);
    });
});
