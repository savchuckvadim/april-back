import { ETimeZone } from '@lib/shared/lib/date';
import { DigestUseCase } from '../use-cases/digest.use-case';
import { portalModelMock } from './digest-list-fields.fixture';
import {
    createDigestMocks,
    DIGEST_DAY as DAY,
    digestFilters,
    listPage,
    mockVoxRows,
} from './digest-use-case.fixture';

/**
 * Готовая копия сегодняшнего дня (решение владельца 22.12.2026): части живут
 * до конца местного дня портала (если копию обновляет фон), открытие берёт
 * их без сборки, «Пересчитать» собирает заново, «данные на» — самое раннее
 * время сборки; фоновое обновление пересобирает только устаревшие части.
 */

/** 12:00 по Москве в день дайджеста. */
const NOW = new Date('2026-10-14T09:00:00Z');
const SECONDS_TO_MIDNIGHT = 12 * 60 * 60;
const OPEN_DAY_TTL = 120;

const setup = async () => {
    mockVoxRows([]);
    const mocks = createDigestMocks();
    mocks.api.call.mockResolvedValue(listPage([]));
    mocks.pbx.init.mockResolvedValue({
        portal: { id: 1 },
        bitrix: { api: mocks.api },
        PortalModel: {
            ...portalModelMock(),
            getTimezone: () => ETimeZone.EUROPE_MOSCOW,
            getConfiguredSalesTaskGroupId: () => undefined,
        },
    } as never);
    const useCase = new DigestUseCase();
    await useCase.init(
        'example.bitrix24.ru',
        mocks.pbx as never,
        mocks.partitions as never,
        mocks.results as never,
    );
    return { mocks, useCase };
};

const ttlOf = (
    mocks: Awaited<ReturnType<typeof setup>>['mocks'],
    keyPart: string,
): number => {
    const call = mocks.partitions.set.mock.calls.find(args =>
        String(args[1]).includes(keyPart),
    ) as unknown[] | undefined;
    return Number(call?.[3]);
};

afterEach(() => jest.restoreAllMocks());

describe('готовая копия сегодняшнего дайджеста', () => {
    it('с копией (keepToday) части живут до конца местного дня портала', async () => {
        const { mocks, useCase } = await setup();
        await useCase.generate(digestFilters(['42']), {
            now: NOW,
            keepToday: true,
        });
        expect(ttlOf(mocks, ':day:')).toBe(SECONDS_TO_MIDNIGHT);
        expect(ttlOf(mocks, ':planned:')).toBe(SECONDS_TO_MIDNIGHT);
    });

    it('без копии (фон выключен) — короткий буфер, как раньше', async () => {
        const { mocks, useCase } = await setup();
        await useCase.generate(digestFilters(['42']), { now: NOW });
        expect(ttlOf(mocks, ':day:')).toBe(OPEN_DAY_TTL);
    });

    it('открытие берёт готовые части без сборки; «данные на» — время их сборки', async () => {
        const { mocks, useCase } = await setup();
        const first = await useCase.generate(digestFilters(['42']), {
            now: NOW,
            keepToday: true,
        });
        const built = mocks.api.call.mock.calls.length;
        expect(built).toBeGreaterThan(0);
        expect(first.dataAsOf).toEqual(expect.any(String));

        const second = await useCase.generate(digestFilters(['7']), {
            now: NOW,
            keepToday: true,
        });

        expect(mocks.api.call.mock.calls.length).toBe(built);
        expect(second.dataAsOf).toBe(first.dataAsOf);
    });

    it('«Пересчитать» собирает всё заново — «данные на» не старее прежнего', async () => {
        const { mocks, useCase } = await setup();
        const first = await useCase.generate(digestFilters(['42']), {
            now: NOW,
            keepToday: true,
        });
        const built = mocks.api.call.mock.calls.length;

        const forced = await useCase.generate(digestFilters(['42']), {
            now: NOW,
            keepToday: true,
            forceRefresh: true,
        });

        expect(mocks.api.call.mock.calls.length).toBeGreaterThan(built);
        expect(Date.parse(forced.dataAsOf ?? '')).toBeGreaterThanOrEqual(
            Date.parse(first.dataAsOf ?? ''),
        );
    });
});

describe('открытие без живого фона (keepToday выключен)', () => {
    const MINUTE = 60_000;
    const realTimers = {
        doNotFake: [
            'setTimeout',
            'clearTimeout',
            'setInterval',
            'clearInterval',
            'setImmediate',
            'clearImmediate',
            'nextTick',
            'queueMicrotask',
        ] as const,
    };
    beforeEach(() => {
        jest.useFakeTimers({
            ...realTimers,
            doNotFake: [...realTimers.doNotFake],
            now: NOW,
        });
    });
    afterEach(() => jest.useRealTimers());

    it('копия, записанная пока фон жил, старше буфера не берётся «как есть» — пересобирается', async () => {
        const { mocks, useCase } = await setup();
        await useCase.generate(digestFilters(['42']), {
            now: NOW,
            keepToday: true,
        });
        const built = mocks.api.call.mock.calls.length;

        jest.setSystemTime(new Date(NOW.getTime() + 10 * MINUTE));
        await useCase.generate(digestFilters(['42']), {
            now: new Date(NOW.getTime() + 10 * MINUTE),
            keepToday: false,
        });

        expect(mocks.api.call.mock.calls.length).toBeGreaterThan(built);
    });

    it('копия моложе буфера берётся без сборки', async () => {
        const { mocks, useCase } = await setup();
        await useCase.generate(digestFilters(['42']), {
            now: NOW,
            keepToday: true,
        });
        const built = mocks.api.call.mock.calls.length;

        jest.setSystemTime(new Date(NOW.getTime() + MINUTE));
        await useCase.generate(digestFilters(['42']), {
            now: new Date(NOW.getTime() + MINUTE),
            keepToday: false,
        });

        expect(mocks.api.call.mock.calls.length).toBe(built);
    });

    it('закрытый день копией не ограничивается — берётся из кэша при любом возрасте', async () => {
        const { mocks, useCase } = await setup();
        const later = new Date(NOW.getTime() + 3 * 24 * 60 * MINUTE);
        await useCase.generate(digestFilters(['42']), { now: later });
        const built = mocks.api.call.mock.calls.length;

        jest.setSystemTime(new Date(later.getTime() + 60 * MINUTE));
        await useCase.generate(digestFilters(['42']), {
            now: new Date(later.getTime() + 60 * MINUTE),
        });

        expect(mocks.api.call.mock.calls.length).toBe(built);
    });
});

describe('фоновое обновление готовой копии (refreshToday)', () => {
    const refresh = (
        useCase: DigestUseCase,
        freshSince: number,
    ): ReturnType<DigestUseCase['refreshToday']> =>
        useCase.refreshToday({
            date: DAY,
            now: NOW,
            freshSince,
            roster: [42],
            overdueTtlSeconds: 1800,
        });

    it('части моложе порога свежести не пересобираются', async () => {
        const { mocks, useCase } = await setup();
        await useCase.generate(digestFilters(['42']), {
            now: NOW,
            keepToday: true,
        });
        const built = mocks.api.call.mock.calls.length;

        const result = await refresh(useCase, Date.now() - 60_000);

        expect(mocks.api.call.mock.calls.length).toBe(built);
        expect(result.parts.sources.day).toBe('кэш');
    });

    it('устаревшие части пересобираются и пишутся до конца дня', async () => {
        const { mocks, useCase } = await setup();
        await useCase.generate(digestFilters(['42']), {
            now: NOW,
            keepToday: true,
        });
        const built = mocks.api.call.mock.calls.length;
        mocks.partitions.set.mockClear();

        const result = await refresh(useCase, Date.now() + 60_000);

        expect(mocks.api.call.mock.calls.length).toBeGreaterThan(built);
        expect(result.parts.sources.day).not.toBe('кэш');
        expect(ttlOf(mocks, ':day:')).toBe(SECONDS_TO_MIDNIGHT);
    });

    it('конверты результатов фон не пишет', async () => {
        const { mocks, useCase } = await setup();
        await refresh(useCase, Date.now() + 60_000);
        expect(mocks.results.setReady).not.toHaveBeenCalled();
    });
});
