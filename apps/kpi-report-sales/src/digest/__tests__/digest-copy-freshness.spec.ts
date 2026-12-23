import { Logger } from '@nestjs/common';
import { ETimeZone } from '@lib/shared/lib/date';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import {
    KPI_DIGEST_BUILD_MARGIN_MS,
    KPI_DIGEST_COPY_MIN_MAX_AGE_MS,
} from '../constants/digest-refresh.const';
import {
    digestCopyMaxAgeMs,
    digestFreshSince,
} from '../lib/digest-freshness.util';
import { DigestUseCase } from '../use-cases/digest.use-case';
import { portalModelMock } from './digest-list-fields.fixture';
import {
    digestFilters,
    listPage,
    mockVoxRows,
} from './digest-use-case.fixture';

/**
 * Свежесть сегодняшней копии при открытии человеком (пороги раздельно для
 * частей дня и задач) и точность «данные на» (только части из кэша).
 */

const MINUTE = 60_000;
/** 12:00 по Москве в день дайджеста. */
const NOW = new Date('2026-10-14T09:00:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE);

describe('digestCopyMaxAgeMs / digestFreshSince', () => {
    it('предельный возраст — два интервала, но не меньше 10 минут', () => {
        expect(digestCopyMaxAgeMs(15)).toBe(30 * MINUTE);
        expect(digestCopyMaxAgeMs(2)).toBe(KPI_DIGEST_COPY_MIN_MAX_AGE_MS);
        expect(digestCopyMaxAgeMs(120)).toBe(240 * MINUTE);
    });

    it('закрытый день — без порога', () => {
        expect(
            digestFreshSince({
                closedDay: true,
                nowMs: 1_000_000,
                keepToday: false,
            }),
        ).toEqual({ parts: undefined, tasks: undefined });
    });

    it('открытый день без копии — буферы частей (120 с) и задач (300 с) раздельно, плюс запас на сборку', () => {
        expect(
            digestFreshSince({
                closedDay: false,
                nowMs: 1_000_000,
                keepToday: false,
            }),
        ).toEqual({
            parts: 1_000_000 - 120_000 - KPI_DIGEST_BUILD_MARGIN_MS,
            tasks: 1_000_000 - 300_000 - KPI_DIGEST_BUILD_MARGIN_MS,
        });
    });

    it('открытый день с копией — предельный возраст для обоих', () => {
        expect(
            digestFreshSince({
                closedDay: false,
                nowMs: 1_000_000,
                keepToday: true,
                copyMaxAgeMs: 30 * MINUTE,
            }),
        ).toEqual({
            parts: 1_000_000 - 30 * MINUTE,
            tasks: 1_000_000 - 30 * MINUTE,
        });
    });
});

const realTimers = [
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'setImmediate',
    'clearImmediate',
    'nextTick',
    'queueMicrotask',
] as const;

/** Портал с группой задач обзвона: задачи реально считаются (пустые). */
const setup = async () => {
    mockVoxRows([]);
    const pending: string[] = [];
    const getList = jest.fn<void, [string, Record<string, unknown>?]>(key => {
        pending.push(key);
    });
    const historyList = jest.fn<void, [string, { taskId: number | string }]>(
        key => {
            pending.push(key);
        },
    );
    const api = {
        call: jest.fn(() => Promise.resolve(listPage([]))),
        addCmdBatch: jest.fn(),
        callBatchWithConcurrency: jest.fn(() => {
            const result: Record<string, unknown> = {};
            for (const key of pending.splice(0)) {
                result[key] = key.startsWith('hist_')
                    ? { list: [] }
                    : { tasks: [] };
            }
            return Promise.resolve([
                { result, result_error: {}, result_total: {}, result_next: {} },
            ] as unknown as IBitrixBatchResponseResult[]);
        }),
    };
    // Подменный кэш С УЧЁТОМ TTL, как AppCache на проде: запись живёт
    // ttlSeconds от момента записи по тем же (фейковым) часам, что и тест.
    const store = new Map<string, unknown>();
    const expiresAt = new Map<string, number>();
    const put = (key: string, data: unknown, ttlSeconds: number): void => {
        store.set(key, data);
        expiresAt.set(key, Date.now() + ttlSeconds * 1000);
    };
    const read = (key: string): unknown => {
        const expires = expiresAt.get(key);
        if (expires !== undefined && expires <= Date.now()) {
            store.delete(key);
            expiresAt.delete(key);
        }
        return store.get(key) ?? null;
    };
    const partitions = {
        get: jest.fn((_d: string, key: string) => Promise.resolve(read(key))),
        set: jest.fn(
            (_d: string, key: string, data: unknown, ttlSeconds: number) => {
                put(key, data, ttlSeconds);
                return Promise.resolve();
            },
        ),
        getMany: jest.fn((_d: string, keys: readonly string[]) =>
            Promise.resolve(keys.map(key => read(key))),
        ),
        setMany: jest.fn(
            (
                _d: string,
                entries: readonly {
                    key: string;
                    data: unknown;
                    ttlSeconds: number;
                }[],
            ) => {
                entries.forEach(entry =>
                    put(entry.key, entry.data, entry.ttlSeconds),
                );
                return Promise.resolve();
            },
        ),
    };
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                portal: { id: 1 },
                bitrix: { api, batch: { task: { getList, historyList } } },
                PortalModel: {
                    ...portalModelMock(),
                    getTimezone: () => ETimeZone.EUROPE_MOSCOW,
                    getConfiguredSalesTaskGroupId: () => 89,
                },
            }),
        ),
    };
    const useCase = new DigestUseCase();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    await useCase.init(
        'example.bitrix24.ru',
        pbx as never,
        partitions as never,
        undefined,
        {
            read: () => Promise.resolve({ enabled: true, dayStartHour: 9 }),
        },
    );
    return { useCase, api, getList, store };
};

const withClock = (now: Date) => jest.setSystemTime(now);

beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: [...realTimers] });
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describe('свежесть частей при открытии человеком', () => {
    const generate = async (
        useCase: DigestUseCase,
        now: Date,
        options: { keepToday?: boolean; copyMaxAgeMs?: number } = {},
    ) => {
        withClock(now);
        return useCase.generate(digestFilters(['42']), { now, ...options });
    };

    it('без фона: партиция задач 4 мин берётся из кэша, 6 мин пересобирается (запись истекла по TTL 300 с)', async () => {
        const { useCase, getList } = await setup();
        await generate(useCase, NOW);
        const built = getList.mock.calls.length;
        expect(built).toBeGreaterThan(0);

        await generate(useCase, at(4));
        expect(getList.mock.calls.length).toBe(built);

        await generate(useCase, at(6));
        expect(getList.mock.calls.length).toBeGreaterThan(built);
    });

    it('без фона: части дня моложе TTL 120 с берутся из кэша, старше — пересобираются', async () => {
        const { useCase, api } = await setup();
        await generate(useCase, NOW);
        const apiCalls = api.call.mock.calls.length;

        await generate(useCase, at(1));
        expect(api.call.mock.calls.length).toBe(apiCalls);

        await generate(useCase, at(3));
        expect(api.call.mock.calls.length).toBeGreaterThan(apiCalls);
    });

    it('с фоном: порог — предельный возраст; моложе — как есть, старше — пересборка', async () => {
        const { useCase, api, getList } = await setup();
        const options = {
            keepToday: true,
            copyMaxAgeMs: digestCopyMaxAgeMs(15),
        };
        await generate(useCase, NOW, options);
        const apiCalls = api.call.mock.calls.length;
        const taskCalls = getList.mock.calls.length;

        await generate(useCase, at(25), options);
        expect(api.call.mock.calls.length).toBe(apiCalls);
        expect(getList.mock.calls.length).toBe(taskCalls);

        await generate(useCase, at(35), options);
        expect(api.call.mock.calls.length).toBeGreaterThan(apiCalls);
        expect(getList.mock.calls.length).toBeGreaterThan(taskCalls);
    });

    it('с фоном и интервалом 2 мин порог не меньше 10 минут', async () => {
        const { useCase, api } = await setup();
        const options = {
            keepToday: true,
            copyMaxAgeMs: digestCopyMaxAgeMs(2),
        };
        await generate(useCase, NOW, options);
        const apiCalls = api.call.mock.calls.length;

        await generate(useCase, at(9), options);
        expect(api.call.mock.calls.length).toBe(apiCalls);

        await generate(useCase, at(11), options);
        expect(api.call.mock.calls.length).toBeGreaterThan(apiCalls);
    });
});

describe('«данные на» (dataAsOf)', () => {
    const run = async (
        useCase: DigestUseCase,
        now: Date,
        extra: { forceRefresh?: boolean; date?: string } = {},
    ) => {
        withClock(now);
        const filters = digestFilters(['42']);
        return useCase.generate(
            { ...filters, date: extra.date ?? filters.date },
            { now, keepToday: true, forceRefresh: extra.forceRefresh },
        );
    };

    it('всё собрано в этом запросе — null (подписи нет)', async () => {
        const { useCase } = await setup();
        expect((await run(useCase, NOW)).dataAsOf).toBeNull();
    });

    it('«Пересчитать» после копии — снова null', async () => {
        const { useCase } = await setup();
        await run(useCase, NOW);
        expect(
            (await run(useCase, at(1), { forceRefresh: true })).dataAsOf,
        ).toBeNull();
    });

    it('всё из кэша — самое раннее время сборки', async () => {
        const { useCase } = await setup();
        await run(useCase, NOW);
        const second = await run(useCase, at(1));
        expect(second.dataAsOf).toBe(NOW.toISOString());
    });

    it('часть пересобрана в запросе — «данные на» по остальным, из кэша', async () => {
        const { useCase, store } = await setup();
        await run(useCase, NOW);
        const dayKey = [...store.keys()].find(key => key.includes(':day:'));
        store.delete(dayKey ?? '');

        const second = await run(useCase, at(20));

        expect(second.dataAsOf).toBe(NOW.toISOString());
    });

    it('без живого фона (keepToday=false) — null, даже если части из кэша', async () => {
        const { useCase } = await setup();
        withClock(NOW);
        await useCase.generate(digestFilters(['42']), { now: NOW });
        withClock(at(1));
        const second = await useCase.generate(digestFilters(['42']), {
            now: at(1),
        });
        expect(second.dataAsOf).toBeNull();
    });

    it('закрытый день — null, даже если части из кэша', async () => {
        const { useCase } = await setup();
        const later = at(3 * 24 * 60);
        await run(useCase, later);
        const second = await run(useCase, at(3 * 24 * 60 + 5));
        expect(second.dataAsOf).toBeNull();
    });
});
