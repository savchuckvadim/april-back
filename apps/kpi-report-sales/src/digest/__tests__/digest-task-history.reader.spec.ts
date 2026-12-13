import { Logger } from '@nestjs/common';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { IncompleteBatchError } from '../../shared/lib/batch-completeness.util';
import type { DigestCacheEntry } from '../cache/digest-partition-cache.service';
import {
    digestTaskCandidateOf,
    digestTaskHistoryEventsOf,
} from '../lib/digest-task-candidate.mapper';
import { DigestTaskHistoryReader } from '../use-cases/digest-task-history.reader';
import { msk, TZ } from './digest-tasks.fixture';

/** Ответ истории как у Битрикса (задача 829633, реальный формат). */
const historyPage = (taskId: number) => ({
    list: [
        {
            id: 1,
            createdDate: '2026-12-04T12:51:03+03:00',
            field: 'NEW',
            value: { from: null, to: null },
            user: { id: '447' },
        },
        {
            id: 2,
            createdDate: '2026-12-04T12:51:07+03:00',
            field: 'UF_CRM_TASK',
            value: { from: '', to: 'C_306773' },
        },
        {
            id: 3,
            createdDate: '2026-12-10T10:56:03+03:00',
            field: 'DEADLINE',
            value: { from: '1796381460', to: '1796904000' },
        },
        {
            id: 4,
            createdDate: '2026-12-11T09:34:03+03:00',
            field: 'STATUS',
            value: { from: 2, to: '' },
        },
    ].map(entry => ({ ...entry, taskId })),
});

/**
 * Битрикс: команды копятся в pending, батч отвечает страницей истории на
 * каждую; `next` — продолжение для указанных ключей; `drop` — пропавшая
 * команда.
 */
function createBitrix(
    options: { next?: Record<string, number>; drop?: string } = {},
) {
    const pending: string[] = [];
    const historyList = jest.fn<
        void,
        [string, { taskId: number; start?: number }]
    >(key => {
        pending.push(key);
    });
    const callBatchWithConcurrency = jest.fn(() => {
        const result: Record<string, unknown> = {};
        const resultNext: Record<string, number> = {};
        for (const key of pending.splice(0)) {
            if (key === options.drop) continue;
            const taskId = Number(key.split('_')[1]);
            result[key] = historyPage(taskId);
            const next = options.next?.[key];
            if (next) resultNext[key] = next;
        }
        return Promise.resolve([
            {
                result,
                result_error: {},
                result_total: {},
                result_next: resultNext,
            },
        ] as unknown as IBitrixBatchResponseResult[]);
    });
    return {
        bitrix: {
            batch: { task: { historyList } },
            api: { callBatchWithConcurrency },
        },
        historyList,
        callBatchWithConcurrency,
    };
}

function createCache(initial: Record<string, unknown> = {}) {
    const store = new Map<string, unknown>(Object.entries(initial));
    return {
        store,
        getMany: jest.fn(<T>(_domain: string, keys: readonly string[]) =>
            Promise.resolve(
                keys.map(key => (store.get(key) ?? null) as T | null),
            ),
        ),
        setMany: jest.fn(
            (_domain: string, entries: readonly DigestCacheEntry[]) => {
                for (const entry of entries) store.set(entry.key, entry.data);
                return Promise.resolve();
            },
        ),
    };
}

const targets = (count: number, from = 1) =>
    Array.from({ length: count }, (_, index) => ({
        taskId: from + index,
        changedAt: msk('2026-12-11T09:34:03'),
    }));

describe('мапперы задач дня', () => {
    it('строка tasks.task.list → кандидат: моменты, статус, привязки; закрыта без даты — момент изменения', () => {
        const task = digestTaskCandidateOf(
            {
                id: '829633',
                title: '  Холодный обзвон  ',
                createdDate: '2026-12-04T12:51:03+03:00',
                changedDate: '2026-12-11T09:34:03+03:00',
                deadline: '2026-12-11T15:00:00+03:00',
                closedDate: null,
                realStatus: '5',
                ufCrmTask: ['CO_15', '', 7, 'D_1024'],
            },
            42,
            TZ,
        );

        expect(task).toEqual({
            id: 829633,
            responsibleId: 42,
            title: 'Холодный обзвон',
            createdAt: msk('2026-12-04T12:51:03'),
            changedAt: msk('2026-12-11T09:34:03'),
            deadlineAt: msk('2026-12-11T15:00:00'),
            closedAt: msk('2026-12-11T09:34:03'),
            closed: true,
            crm: ['CO_15', 'D_1024'],
        });
        expect(digestTaskCandidateOf({ title: 'без id' }, 42, TZ)).toBeNull();
    });

    it('история: только DEADLINE и STATUS, значения строками, пустые — null', () => {
        expect(digestTaskHistoryEventsOf(historyPage(829633))).toEqual([
            {
                id: 3,
                at: msk('2026-12-10T10:56:03'),
                field: 'DEADLINE',
                from: '1796381460',
                to: '1796904000',
            },
            {
                id: 4,
                at: msk('2026-12-11T09:34:03'),
                field: 'STATUS',
                from: '2',
                to: null,
            },
        ]);
        expect(digestTaskHistoryEventsOf({})).toEqual([]);
    });
});

describe('DigestTaskHistoryReader', () => {
    it('пачки по 50: 120 задач — три батча по одному, одна задача на команду', async () => {
        const mocks = createBitrix();
        const cache = createCache();
        const reader = new DigestTaskHistoryReader(
            mocks.bitrix,
            cache as never,
            'a.bitrix24.ru',
            new Logger('t'),
        );

        const result = await reader.read(targets(120));

        expect(mocks.callBatchWithConcurrency).toHaveBeenCalledTimes(3);
        expect(mocks.callBatchWithConcurrency).toHaveBeenCalledWith(1, {
            strict: true,
        });
        expect(mocks.historyList).toHaveBeenCalledTimes(120);
        expect(mocks.historyList.mock.calls[0]).toEqual([
            'hist_1_0',
            { taskId: 1 },
        ]);
        expect(result.calls).toBe(120);
        expect(result.missing.size).toBe(0);
        expect(result.events.get(1)?.map(event => event.field)).toEqual([
            'DEADLINE',
            'STATUS',
        ]);
    });

    it('пропавшая команда — громкая ошибка, а не тихо пустая история', async () => {
        const mocks = createBitrix({ drop: 'hist_2_0' });
        const reader = new DigestTaskHistoryReader(
            mocks.bitrix,
            createCache() as never,
            'a.bitrix24.ru',
            new Logger('t'),
        );

        await expect(reader.read(targets(3))).rejects.toBeInstanceOf(
            IncompleteBatchError,
        );
    });

    it('есть продолжение (next) — дочитывает страницу с start и склеивает события', async () => {
        const mocks = createBitrix({ next: { hist_1_0: 50 } });
        const reader = new DigestTaskHistoryReader(
            mocks.bitrix,
            createCache() as never,
            'a.bitrix24.ru',
            new Logger('t'),
        );

        const result = await reader.read(targets(1));

        expect(mocks.historyList.mock.calls.map(call => call[1])).toEqual([
            { taskId: 1 },
            { taskId: 1, start: 50 },
        ]);
        expect(result.calls).toBe(2);
        expect(result.events.get(1)).toHaveLength(4);
    });

    it('предохранитель: больше лимита вызовов — остаток missing, прочитанное — в кэш', async () => {
        const mocks = createBitrix();
        const cache = createCache();
        const reader = new DigestTaskHistoryReader(
            mocks.bitrix,
            cache as never,
            'a.bitrix24.ru',
            new Logger('t'),
            60,
        );

        const result = await reader.read(targets(100));

        expect(result.calls).toBe(60);
        expect(mocks.callBatchWithConcurrency).toHaveBeenCalledTimes(2);
        expect(result.missing.size).toBe(40);
        expect(result.missing.has(61)).toBe(true);
        expect(result.events.has(61)).toBe(false);
        expect(cache.store.size).toBe(60);
    });

    it('кэш по id и моменту изменения: повтор не ходит в Битрикс, изменённая задача — читается заново', async () => {
        const mocks = createBitrix();
        const cache = createCache();
        const reader = new DigestTaskHistoryReader(
            mocks.bitrix,
            cache as never,
            'a.bitrix24.ru',
            new Logger('t'),
        );

        await reader.read(targets(2));
        const [entry] = cache.setMany.mock.calls[0][1];
        expect(entry).toMatchObject({
            key: `v1:task-hist:1:${msk('2026-12-11T09:34:03')}`,
            ttlSeconds: 30 * 24 * 60 * 60,
            group: 'task-history',
        });

        const again = await reader.read(targets(2));
        expect(again.cached).toBe(2);
        expect(again.calls).toBe(0);
        expect(mocks.historyList).toHaveBeenCalledTimes(2);

        const changed = await reader.read([
            { taskId: 1, changedAt: msk('2026-12-11T18:00:00') },
        ]);
        expect(changed.calls).toBe(1);
        expect(mocks.historyList).toHaveBeenCalledTimes(3);
    });

    it('кэш недоступен — история читается из Битрикса, подсчёт не падает', async () => {
        const mocks = createBitrix();
        const cache = createCache();
        cache.getMany.mockRejectedValueOnce(new Error('redis down'));
        const reader = new DigestTaskHistoryReader(
            mocks.bitrix,
            cache as never,
            'a.bitrix24.ru',
            new Logger('t'),
        );

        const result = await reader.read(targets(2));

        expect(result.calls).toBe(2);
        expect(result.events.size).toBe(2);
    });
});
