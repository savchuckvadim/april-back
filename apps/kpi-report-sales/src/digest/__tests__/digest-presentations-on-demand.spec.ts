import type { IsoDate } from '../../shared/lib/month-segments.util';
import { buildDigestPresentationsKey } from '../cache/digest-cache-key.util';
import { KPI_DIGEST_SOURCES } from '../constants/digest.const';
import { resolveDigestDealFields } from '../lib/digest-deal-fields.util';
import { resolveDigestListFields } from '../lib/digest-list-fields.util';
import { formatDigestTimings } from '../lib/digest-timings.util';
import type { DigestPresentationsPartition } from '../types/digest-presentations.type';
import {
    DigestDayPartitionsLoader,
    withDigestPresentations,
} from '../use-cases/digest-day-partitions.loader';
import { DigestPresentationsLoader } from '../use-cases/digest-presentations.loader';
import { DigestUseCase } from '../use-cases/digest.use-case';
import { DEAL_PORTAL } from './digest-deal-portal.fixture';
import { listElement, portalModelMock } from './digest-list-fields.fixture';
import {
    createDigestMocks,
    DIGEST_DAY,
    digestFilters,
    mockVoxRows,
} from './digest-use-case.fixture';

/**
 * Часть C по требованию: `onDemand` берёт презентации только готовыми из
 * кэша (тот же порог свежести), иначе не считает — `deferred`; `now` (по
 * умолчанию, старый фронт) — как раньше; `now` после `onDemand` — основа из
 * кэша частей, считаются только презентации; фон готовой копии (`load`)
 * по-прежнему собирает их полностью.
 */

const DOMAIN = 'example.bitrix24.ru';
const DAY = DIGEST_DAY as IsoDate;
/** Следующий день: 14.10 закрыт, части живут долго. */
const NOW = new Date(2026, 9, 15, 10, 0, 0);
const PRES_KEY = buildDigestPresentationsKey(DAY);

const partitionOf = (builtAt: string): DigestPresentationsPartition => ({
    date: DAY,
    items: [],
    sales: [],
    truncated: false,
    warnings: [],
    builtAt,
});

afterEach(() => jest.restoreAllMocks());

/** Сборка презентаций из Битрикса — подставная: считаем, сколько раз шла. */
const spyBuild = () =>
    jest
        .spyOn(DigestPresentationsLoader.prototype, 'load')
        .mockResolvedValue(partitionOf(NOW.toISOString()));

function mocksOf(cache: Record<string, unknown> = {}) {
    const mocks = createDigestMocks({
        cache,
        dayRows: [
            listElement({
                id: 1,
                userId: 42,
                type: 21,
                action: 13,
                eventDate: '14.10.2026 10:00:00',
            }),
        ],
    });
    const partitions = {
        ...mocks.partitions,
        getMany: jest.fn((_domain: string, keys: readonly string[]) =>
            Promise.resolve(keys.map(() => null)),
        ),
        setMany: jest.fn(() => Promise.resolve()),
    };
    return { ...mocks, partitions };
}

function loaderOf(mocks: ReturnType<typeof mocksOf>) {
    const logger = { warn: jest.fn(), log: jest.fn() };
    const loader = new DigestDayPartitionsLoader({
        domain: DOMAIN,
        api: mocks.api as never,
        fields: resolveDigestListFields(portalModelMock() as never),
        dealFields: resolveDigestDealFields(
            portalModelMock(DEAL_PORTAL) as never,
        ),
        cache: mocks.partitions as never,
        logger: logger as never,
    });
    return { loader, logger };
}

const timing = { now: NOW, force: false };

describe('DigestDayPartitionsLoader.loadPresentations: по требованию', () => {
    it('onDemand, готовых нет — не считаются: deferred, сделки не читаются, кэш не пишется', async () => {
        const build = spyBuild();
        const mocks = mocksOf();
        const { loader } = loaderOf(mocks);
        const warnings: string[] = [];

        const part = await loader.loadPresentations(
            DAY,
            timing,
            warnings,
            'onDemand',
        );

        expect(part).toMatchObject({ value: null, deferred: true });
        expect(build).not.toHaveBeenCalled();
        expect(mocks.partitions.set).not.toHaveBeenCalled();
        expect(warnings).toEqual([]);
    });

    it('onDemand, готовые в кэше (прогрев, прошлое открытие) — сразу, как сейчас', async () => {
        const build = spyBuild();
        const cached = partitionOf('2026-10-14T18:00:00.000Z');
        const { loader } = loaderOf(mocksOf({ [PRES_KEY]: cached }));

        const part = await loader.loadPresentations(
            DAY,
            timing,
            [],
            'onDemand',
        );

        expect(part.value).toEqual(cached);
        expect(part.source).toBe(KPI_DIGEST_SOURCES.cache);
        expect(part.deferred).toBeUndefined();
        expect(build).not.toHaveBeenCalled();
    });

    it('onDemand, готовые старше порога свежести — не пересобираются: deferred', async () => {
        const build = spyBuild();
        const { loader } = loaderOf(
            mocksOf({ [PRES_KEY]: partitionOf('2026-10-15T06:00:00.000Z') }),
        );

        const part = await loader.loadPresentations(
            DAY,
            { ...timing, freshSince: Date.parse('2026-10-15T07:00:00.000Z') },
            [],
            'onDemand',
        );

        expect(part.deferred).toBe(true);
        expect(build).not.toHaveBeenCalled();
    });

    it('onDemand, кэш недоступен — deferred и запись в журнал, не сбой раздела', async () => {
        const build = spyBuild();
        const mocks = mocksOf();
        mocks.partitions.get.mockRejectedValueOnce(new Error('Redis down'));
        const { loader, logger } = loaderOf(mocks);
        const warnings: string[] = [];

        const part = await loader.loadPresentations(
            DAY,
            timing,
            warnings,
            'onDemand',
        );

        expect(part.deferred).toBe(true);
        expect(warnings).toEqual([]);
        expect(logger.warn).toHaveBeenCalledWith(
            expect.stringContaining('Redis down'),
        );
        expect(build).not.toHaveBeenCalled();
    });

    it('без режима (now) — как раньше: собираются и пишутся в кэш', async () => {
        const build = spyBuild();
        const mocks = mocksOf();
        const { loader } = loaderOf(mocks);

        const part = await loader.loadPresentations(DAY, timing, []);

        expect(build).toHaveBeenCalledTimes(1);
        expect(part.value).not.toBeNull();
        expect(part.deferred).toBeUndefined();
        expect(mocks.store.has(PRES_KEY)).toBe(true);
    });

    it('фон готовой копии (load) прогревает презентации полностью: нет готовых — собирает, устаревшие — пересобирает', async () => {
        mockVoxRows([]);
        const build = spyBuild();
        const empty = loaderOf(mocksOf()).loader;
        const stale = loaderOf(
            mocksOf({ [PRES_KEY]: partitionOf('2026-10-15T06:00:00.000Z') }),
        ).loader;

        const fresh = await empty.load(DAY, timing, []);
        const rebuilt = await stale.load(
            DAY,
            { ...timing, freshSince: Date.parse('2026-10-15T07:00:00.000Z') },
            [],
        );

        expect(build).toHaveBeenCalledTimes(2);
        expect(fresh.presentations).not.toBeNull();
        expect(rebuilt.presentations?.builtAt).toBe(NOW.toISOString());
        expect(rebuilt.sources.presentations).toBe(KPI_DIGEST_SOURCES.bitrix);
    });
});

describe('DigestUseCase: презентации по требованию', () => {
    async function useCaseOf(cache: Record<string, unknown> = {}) {
        const mocks = mocksOf(cache);
        const useCase = new DigestUseCase();
        await useCase.init(
            DOMAIN,
            mocks.pbx as never,
            mocks.partitions as never,
            mocks.results as never,
        );
        return { mocks, useCase };
    }

    it('onDemand без готовых — раздел deferred, итог без презентаций; основа и задачи — как без флага', async () => {
        mockVoxRows([]);
        const build = spyBuild();
        const deferred = await useCaseOf();
        const plain = await useCaseOf();

        const onDemand = await deferred.useCase.generate(
            digestFilters(['42']),
            {
                now: NOW,
                presentations: 'onDemand',
            },
        );
        const now = await plain.useCase.generate(digestFilters(['42']), {
            now: NOW,
        });

        expect(onDemand.sections).toEqual({
            tasks: now.sections.tasks,
            presentations: 'deferred',
        });
        expect(onDemand.presentations).toBeNull();
        expect(onDemand.employees).toEqual(now.employees);
        expect(onDemand.summary).toEqual(now.summary);
        // Без флага — как раньше: посчитаны.
        expect(now.sections.presentations).toBe('ready');
        expect(build).toHaveBeenCalledTimes(1);
        // Итог пишется — запросу now его не отдаст контроллер.
        expect(deferred.mocks.results.setReady).toHaveBeenCalledTimes(1);
    });

    it('onDemand с готовыми в кэше — презентации в ответе, сборки нет', async () => {
        mockVoxRows([]);
        const build = spyBuild();
        const { useCase } = await useCaseOf({
            [PRES_KEY]: partitionOf('2026-10-14T18:00:00.000Z'),
        });

        const report = await useCase.generate(digestFilters(['42']), {
            now: NOW,
            presentations: 'onDemand',
        });

        expect(report.sections.presentations).toBe('ready');
        expect(report.presentations).not.toBeNull();
        expect(build).not.toHaveBeenCalled();
    });

    it('now после onDemand — основа из кэша частей (Битрикс не читается), считаются только презентации', async () => {
        const fetchRows = mockVoxRows([]);
        const build = spyBuild();
        const { mocks, useCase } = await useCaseOf();

        const first = await useCase.generate(digestFilters(['42']), {
            now: NOW,
            presentations: 'onDemand',
        });
        const callsAfterFirst = mocks.api.call.mock.calls.length;
        const second = await useCase.generate(digestFilters(['42']), {
            now: NOW,
            presentations: 'now',
        });

        expect(first.sections.presentations).toBe('deferred');
        expect(second.sections.presentations).toBe('ready');
        expect(build).toHaveBeenCalledTimes(1);
        // Записи дня и план — только в первый раз, звонки — тоже.
        expect(callsAfterFirst).toBe(2);
        expect(mocks.api.call).toHaveBeenCalledTimes(2);
        expect(fetchRows).toHaveBeenCalledTimes(1);
        expect(second.employees).toEqual(first.employees);
        expect(second.summary).toEqual(first.summary);
    });

    it('«Пересчитать» с onDemand — презентации считаются (иначе потом взялись бы прежние из кэша)', async () => {
        mockVoxRows([]);
        const build = spyBuild();
        const { useCase } = await useCaseOf({
            [PRES_KEY]: partitionOf('2026-10-14T18:00:00.000Z'),
        });

        const report = await useCase.generate(digestFilters(['42']), {
            now: NOW,
            forceRefresh: true,
            presentations: 'onDemand',
        });

        expect(build).toHaveBeenCalledTimes(1);
        expect(report.sections.presentations).toBe('ready');
    });
});

describe('Строка журнала: презентации по требованию', () => {
    it('не считались — так и сказано, без числа обращений', () => {
        const base = {
            day: partitionOf('x') as never,
            planned: partitionOf('x') as never,
            calls: null,
            sources: {
                day: KPI_DIGEST_SOURCES.cache,
                planned: KPI_DIGEST_SOURCES.cache,
                calls: KPI_DIGEST_SOURCES.cache,
            },
            timings: {
                records: { ms: 1, source: KPI_DIGEST_SOURCES.cache },
                calls: { ms: 1, source: KPI_DIGEST_SOURCES.cache },
            },
        };
        const parts = withDigestPresentations(base, {
            value: null,
            source: KPI_DIGEST_SOURCES.cache,
            ms: 3,
            stats: null,
            deferred: true,
        });

        const line = formatDigestTimings(DOMAIN, DAY, {
            ...parts.timings,
            overdueMs: 0,
            tasks: { ms: 0, tasks: 0, history: 0 },
            totalMs: 5,
        });

        expect(line).toContain(
            'презентации 3 мс (по требованию — не считались)',
        );
    });
});
