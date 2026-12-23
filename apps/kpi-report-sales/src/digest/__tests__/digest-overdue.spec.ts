import { Logger } from '@nestjs/common';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import type { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import { KPI_DIGEST_OVERDUE_TTL_SECONDS } from '../constants/digest.const';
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
    taskGroupId: 41,
};

const keyOf = (userId: number | string) => `tasks_count_user_${userId}`;

/**
 * Битрикс: на команду-счётчик сотрудника — total по фильтру (`totals`);
 * пустой ответ — без total, как у Битрикса. `drop` — команды, пропавшие
 * из ответа. Пачки — по вызовам callBatchWithConcurrency.
 */
function createLoader(
    totals: Record<string, number>,
    options: { fail?: boolean; drop?: string[] } = {},
    portal: DigestOverduePortal = PORTAL,
) {
    const pending: string[] = [];
    const batches: string[][] = [];
    const getList = jest.fn<
        void,
        [
            string,
            Record<string, unknown>,
            string[],
            Record<string, string>,
            number,
        ]
    >(key => {
        pending.push(key);
    });
    const callBatchWithConcurrency = jest.fn(() => {
        if (options.fail) return Promise.reject(new Error('лимит Битрикса'));
        const keys = pending.splice(0);
        batches.push(keys);
        const result: Record<string, unknown> = {};
        const resultTotal: Record<string, number> = {};
        for (const key of keys) {
            if (options.drop?.includes(key)) continue;
            const total = totals[key] ?? 0;
            result[key] = { tasks: total ? [{ id: '1' }] : [] };
            if (total) resultTotal[key] = total;
        }
        return Promise.resolve([
            { result, result_total: resultTotal, result_error: {} },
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
    return { loader, getList, partitions, batches };
}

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

    it('сегодня: число — total команды-счётчика сотрудника (start 0, только ID), без выкачки задач; кэш короткий', async () => {
        const { loader, getList, partitions, batches } = createLoader({
            [keyOf(1)]: 584,
        });

        const snapshot = await loader.loadForDay(
            TODAY,
            [1, 2],
            { now: NOW, force: false },
            [],
        );

        // У сотрудника 2 пустой ответ без total — 0 (в снимке нет).
        expect(snapshot?.byUser).toEqual({ '1': 584 });
        expect(batches).toEqual([[keyOf(1), keyOf(2)]]);
        expect(getList.mock.calls[0]).toEqual([
            keyOf(1),
            {
                RESPONSIBLE_ID: '1',
                GROUP_ID: 41,
                '<DEADLINE': NOW.toISOString(),
                '!REAL_STATUS': ['4', '5'],
            },
            ['ID'],
            { id: 'asc' },
            0,
        ]);
        expect(partitions.set).toHaveBeenCalledWith(
            PORTAL.domain,
            'v1:overdue:2026-12-10:1_2',
            snapshot,
            KPI_DIGEST_OVERDUE_TTL_SECONDS,
            'overdue',
        );

        // Повтор в пределах TTL — из кэша, без Битрикса.
        await loader.loadForDay(TODAY, [2, 1], { now: NOW, force: false }, []);
        expect(getList).toHaveBeenCalledTimes(2);
    });

    it('снимок около полуночи не отдаётся дайджесту нового дня: ключ включает день', async () => {
        const { loader, getList } = createLoader({ [keyOf(1)]: 5 });
        const lateNow = new Date(2026, 11, 10, 23, 50, 0);
        const nextNow = new Date(2026, 11, 11, 0, 20, 0);

        await loader.loadForDay(TODAY, [1], { now: lateNow, force: false }, []);
        const next = await loader.loadForDay(
            '2026-12-11' as IsoDate,
            [1],
            { now: nextNow, force: false },
            [],
        );

        // Новый день — свой ключ: второй запрос идёт в Битрикс, а не в кэш.
        expect(getList).toHaveBeenCalledTimes(2);
        expect(next?.builtAt).toBe(nextNow.toISOString());
    });

    it('больше 50 сотрудников — две пачки последовательно (50 + остаток)', async () => {
        const ids = Array.from({ length: 51 }, (_, index) => index + 1);
        const { loader, batches } = createLoader({
            [keyOf(1)]: 3,
            [keyOf(51)]: 7,
        });

        const snapshot = await loader.loadForDay(
            TODAY,
            ids,
            { now: NOW, force: false },
            [],
        );

        expect(batches.map(batch => batch.length)).toEqual([50, 1]);
        expect(batches[1]).toEqual([keyOf(51)]);
        expect(snapshot?.byUser).toEqual({ '1': 3, '51': 7 });
    });

    it('пропавшая команда — предупреждение и нули (снимка нет), дайджест не падает', async () => {
        const { loader, partitions } = createLoader(
            { [keyOf(1)]: 3 },
            { drop: [keyOf(2)] },
        );
        const warnings: string[] = [];

        await expect(
            loader.loadForDay(
                TODAY,
                [1, 2],
                { now: NOW, force: false },
                warnings,
            ),
        ).resolves.toBeNull();
        expect(warnings[0]).toContain('Просроченные задачи недоступны');
        expect(warnings[0]).toContain(keyOf(2));
        expect(partitions.set).not.toHaveBeenCalled();
    });

    it('группа обзвона у портала не задана — в Битрикс не ходим, нули', async () => {
        const { loader, getList, partitions } = createLoader(
            {},
            {},
            { ...PORTAL, taskGroupId: undefined },
        );
        const warnings: string[] = [];

        await expect(
            loader.loadForDay(TODAY, [1], { now: NOW, force: true }, warnings),
        ).resolves.toBeNull();
        expect(getList).not.toHaveBeenCalled();
        expect(partitions.set).not.toHaveBeenCalled();
    });

    it('задачи недоступны — предупреждение и нули, дайджест не падает', async () => {
        const { loader } = createLoader({}, { fail: true });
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
            sections: { tasks: 'ready', presentations: 'failed' },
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

describe('DigestOverdueTasksLoader: снимок по ростеру (фон)', () => {
    const ROSTER_KEY = 'v1:overdue-roster';
    const roster = (
        byUser: Record<string, number>,
        covered: number[],
        builtAt = NOW.toISOString(),
    ) => ({ byUser, covered, builtAt });

    it('выборка человека берётся из снимка по ростеру — без запросов к Битриксу', async () => {
        const { loader, getList, partitions } = createLoader({});
        await partitions.set(
            PORTAL.domain,
            ROSTER_KEY,
            roster({ '1': 5, '2': 3 }, [1, 2, 3]),
        );

        const snapshot = await loader.loadForDay(
            TODAY,
            [1, 3],
            { now: NOW, force: false },
            [],
        );

        // Сотрудник 3 охвачен ростером и не в карте — значит 0.
        expect(snapshot?.byUser).toEqual({ '1': 5 });
        expect(getList).not.toHaveBeenCalled();
    });

    it('сотрудник вне ростера считается маленькой своей выборкой', async () => {
        const { loader, batches, partitions } = createLoader({
            [keyOf(9)]: 4,
        });
        await partitions.set(
            PORTAL.domain,
            ROSTER_KEY,
            roster({ '1': 5 }, [1, 2]),
        );

        const snapshot = await loader.loadForDay(
            TODAY,
            [1, 9],
            { now: NOW, force: false },
            [],
        );

        expect(snapshot?.byUser).toEqual({ '1': 5, '9': 4 });
        expect(batches).toEqual([[keyOf(9)]]);
    });

    it('«Пересчитать» снимок ростера не читает — свежая своя выборка', async () => {
        const { loader, batches, partitions } = createLoader({ [keyOf(1)]: 8 });
        await partitions.set(
            PORTAL.domain,
            ROSTER_KEY,
            roster({ '1': 5 }, [1]),
        );

        const snapshot = await loader.loadForDay(
            TODAY,
            [1],
            { now: NOW, force: true },
            [],
        );

        expect(snapshot?.byUser).toEqual({ '1': 8 });
        expect(batches).toHaveLength(1);
    });

    it('нет снимка ростера — считается как раньше', async () => {
        const { loader, batches } = createLoader({ [keyOf(1)]: 2 });
        const snapshot = await loader.loadForDay(
            TODAY,
            [1],
            { now: NOW, force: false },
            [],
        );
        expect(snapshot?.byUser).toEqual({ '1': 2 });
        expect(batches).toHaveLength(1);
    });

    it('фон: снимок по всему ростеру пишется с охватом и своим TTL', async () => {
        const { loader, partitions } = createLoader({
            [keyOf(1)]: 7,
            [keyOf(2)]: 0,
        });
        const snapshot = await loader.refreshRoster(
            PORTAL,
            [1, 2],
            { now: NOW, freshSince: NOW.getTime() - 1, ttlSeconds: 1800 },
            [],
        );

        expect(snapshot).toEqual({
            byUser: { '1': 7 },
            builtAt: NOW.toISOString(),
            covered: [1, 2],
        });
        expect(partitions.set).toHaveBeenCalledWith(
            PORTAL.domain,
            ROSTER_KEY,
            snapshot,
            1800,
            'overdue',
        );
    });

    it('фон: свежий снимок (собран после порога) не пересобирается', async () => {
        const { loader, getList, partitions } = createLoader({});
        await partitions.set(
            PORTAL.domain,
            ROSTER_KEY,
            roster({ '1': 5 }, [1], NOW.toISOString()),
        );
        await loader.refreshRoster(
            PORTAL,
            [1],
            { now: NOW, freshSince: NOW.getTime() - 60_000, ttlSeconds: 60 },
            [],
        );
        expect(getList).not.toHaveBeenCalled();
    });

    it('фон: сбой Битрикса — предупреждение и null, не исключение', async () => {
        const { loader } = createLoader({}, { fail: true });
        const warnings: string[] = [];
        await expect(
            loader.refreshRoster(
                PORTAL,
                [1],
                { now: NOW, freshSince: NOW.getTime(), ttlSeconds: 60 },
                warnings,
            ),
        ).resolves.toBeNull();
        expect(warnings).toHaveLength(1);
    });
});
