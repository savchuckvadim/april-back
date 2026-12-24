import { Logger } from '@nestjs/common';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { resolveDigestDealFields } from '../lib/digest-deal-fields.util';
import { digestExclusiveOf } from '../lib/digest-exclusive.util';
import { resolveDigestListFields } from '../lib/digest-list-fields.util';
import { DigestDayPartitionsLoader } from '../use-cases/digest-day-partitions.loader';
import {
    DigestTasksLoader,
    type DigestTasksPortal,
} from '../use-cases/digest-tasks.loader';
import {
    delay,
    MemoryBuildLocks,
    memoryPartitionCache,
    TEST_BUILD_WAIT,
} from './digest-build-lock.fixture';
import { DEAL_PORTAL } from './digest-deal-portal.fixture';
import { portalModelMock } from './digest-list-fields.fixture';
import { TZ } from './digest-tasks.fixture';
import { mockVoxRows } from './digest-use-case.fixture';

/**
 * Две одновременные генерации одного дня (две выборки сотрудников, два
 * воркера, у каждого свой инстанс Битрикса) с общим кэшем и замками: общие
 * части дня (события, план, звонки, презентации) и задачи совпавших
 * сотрудников из Битрикса читает только первая, вторая ждёт и берёт их из
 * кэша; задачи «своих» сотрудников вторая читает сама.
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const DAY = '2026-12-18' as IsoDate;
const NOW = new Date('2026-12-18T11:38:00+03:00');
const portalModel = portalModelMock(DEAL_PORTAL);

afterEach(() => jest.restoreAllMocks());

/** Api портала: пустые страницы с паузой (второй расчёт застаёт первый). */
const createApi = () => {
    const pending: string[] = [];
    return {
        call: jest.fn<
            Promise<{ result: unknown[]; total: number }>,
            [string, Record<string, unknown>]
        >(async () => {
            await delay(10);
            return { result: [], total: 0 };
        }),
        addCmdBatch: jest.fn<void, [string, string, Record<string, unknown>]>(
            key => {
                pending.push(key);
            },
        ),
        callBatchWithConcurrency: jest.fn(async () => {
            await delay(10);
            const result = Object.fromEntries(
                pending.splice(0).map(key => [key, []]),
            );
            return [{ result, result_total: {}, result_error: {} }];
        }),
    };
};

/** Инстанс Битрикса задач: tasks.task.list пачкой, пустые страницы с паузой. */
const createTasksBitrix = () => {
    const pending: string[] = [];
    const getList = jest.fn((key: string) => {
        pending.push(key);
    });
    const callBatchWithConcurrency = jest.fn(async () => {
        await delay(10);
        const result: Record<string, unknown> = {};
        for (const key of pending.splice(0)) result[key] = { tasks: [] };
        return [
            { result, result_error: {}, result_total: {}, result_next: {} },
        ] as unknown as IBitrixBatchResponseResult[];
    });
    return {
        bitrix: {
            batch: { task: { getList, historyList: jest.fn() } },
            api: { callBatchWithConcurrency },
        },
        getList,
    };
};

describe('одновременные генерации одного дня', () => {
    it('общие партиции дня: Битрикс читает только первая генерация, вторая — из кэша', async () => {
        const vox = mockVoxRows([]);
        const cache = memoryPartitionCache();
        const locks = new MemoryBuildLocks();
        const logger = new Logger('test');
        const loaderOf = (api: ReturnType<typeof createApi>) =>
            new DigestDayPartitionsLoader({
                domain: DOMAIN,
                api: api as never,
                fields: resolveDigestListFields(portalModel as never),
                dealFields: resolveDigestDealFields(portalModel as never),
                cache: cache as never,
                exclusive: digestExclusiveOf(
                    locks,
                    DOMAIN,
                    logger,
                    TEST_BUILD_WAIT,
                ),
                logger,
            });
        const first = createApi();
        const second = createApi();
        const options = { now: NOW, force: false };

        const [a, b] = await Promise.all([
            loaderOf(first).load(DAY, options, []),
            loaderOf(second).load(DAY, options, []),
        ]);

        // События, план и презентации (сделки) — только у первой.
        expect(first.call).toHaveBeenCalled();
        expect(
            first.addCmdBatch.mock.calls.some(
                call => call[1] === 'crm.deal.list',
            ),
        ).toBe(true);
        expect(second.call).not.toHaveBeenCalled();
        expect(second.addCmdBatch).not.toHaveBeenCalled();
        expect(vox).toHaveBeenCalledTimes(1);
        expect(b.day).toEqual(a.day);
        expect(b.presentations).toEqual(a.presentations);
        expect(b.timings.records.source).toBe('кэш');
        expect(locks.held.size).toBe(0);
    });

    it('задачи дня: совпавших сотрудников вторая ждёт у первой, своих читает сама', async () => {
        const cache = memoryPartitionCache();
        const locks = new MemoryBuildLocks();
        const logger = new Logger('test');
        const portal: DigestTasksPortal & { taskGroupId: number } = {
            domain: DOMAIN,
            timezone: TZ,
            taskGroupId: 89,
        };
        const loaderOf = (mocks: ReturnType<typeof createTasksBitrix>) =>
            new DigestTasksLoader(
                mocks.bitrix as never,
                () => portal,
                cache as never,
                logger,
                digestExclusiveOf(locks, DOMAIN, logger, TEST_BUILD_WAIT),
            );
        const first = createTasksBitrix();
        const second = createTasksBitrix();
        const options = { now: NOW, force: false, dayStartHour: 9 };
        const keysOf = (mocks: ReturnType<typeof createTasksBitrix>) =>
            mocks.getList.mock.calls.map(call => call[0]);

        const [, b] = await Promise.all([
            loaderOf(first).load(portal, DAY, [42], options),
            loaderOf(second).load(portal, DAY, [42, 7], options),
        ]);

        expect(keysOf(first).length).toBeGreaterThan(0);
        expect(
            keysOf(first).every(key => key.startsWith('tasks_user_42')),
        ).toBe(true);
        expect(keysOf(second).length).toBeGreaterThan(0);
        expect(
            keysOf(second).every(key => key.startsWith('tasks_user_7')),
        ).toBe(true);
        expect(Object.keys(b.byUser).sort()).toEqual(['42', '7']);
        expect(locks.held.size).toBe(0);
    });

    it('«Пересчитать» не ждёт идущий расчёт соседа: читает заново и кладёт в кэш', async () => {
        const cache = memoryPartitionCache();
        const locks = new MemoryBuildLocks();
        const logger = new Logger('test');
        const portal: DigestTasksPortal & { taskGroupId: number } = {
            domain: DOMAIN,
            timezone: TZ,
            taskGroupId: 89,
        };
        locks.holdForeign(DOMAIN, 'v1:tasks:2026-12-18:42');
        const forced = createTasksBitrix();
        const startedAt = Date.now();

        await new DigestTasksLoader(
            forced.bitrix as never,
            () => portal,
            cache as never,
            logger,
            digestExclusiveOf(locks, DOMAIN, logger, TEST_BUILD_WAIT),
        ).load(portal, DAY, [42], { now: NOW, force: true, dayStartHour: 9 });

        expect(forced.getList).toHaveBeenCalled();
        expect(Date.now() - startedAt).toBeLessThan(TEST_BUILD_WAIT.waitMs);
        expect(cache.store.has('v1:tasks:2026-12-18:42')).toBe(true);
    });
});
