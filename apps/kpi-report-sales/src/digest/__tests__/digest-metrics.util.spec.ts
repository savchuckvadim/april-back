import { KPI_METRIC } from '../../shared/metrics';
import {
    breakMetric,
    metricRows,
    resetMetrics,
} from '../../shared/metrics/__tests__/metric-rows.fixture';
import { KPI_TASK_STORE_VALUE_SOURCE } from '../../task-store/source';
import { KPI_DIGEST_SOURCES } from '../constants/digest.const';
import {
    digestSectionMetrics,
    observeDigestTimings,
} from '../lib/digest-metrics.util';
import type { DigestTimings } from '../types/digest-timings.type';

/** Всё из нашей базы, презентации — из кэша. */
const timingsOf = (extra: Partial<DigestTimings> = {}): DigestTimings => ({
    records: { ms: 1_200, source: KPI_DIGEST_SOURCES.store },
    calls: { ms: 30, source: KPI_DIGEST_SOURCES.store },
    tasks: {
        ms: 400,
        tasks: 412,
        history: 0,
        source: KPI_TASK_STORE_VALUE_SOURCE.store,
    },
    overdueMs: 20,
    overdueSource: KPI_TASK_STORE_VALUE_SOURCE.store,
    presentationsMs: 5,
    totalMs: 1_700,
    ...extra,
});

const sourcesOf = (timings: DigestTimings) =>
    Object.fromEntries(
        digestSectionMetrics(timings).map(({ section, source }) => [
            section,
            source,
        ]),
    );

describe('метрики частей дайджеста', () => {
    beforeEach(resetMetrics);
    afterEach(() => jest.restoreAllMocks());

    it('каждая часть — со временем и источником', async () => {
        expect(observeDigestTimings(timingsOf())).toBe('store');
        expect(
            await metricRows(KPI_METRIC.digestSectionSeconds, 'sum'),
        ).toEqual([
            { section: 'records', source: 'store', value: 1.2 },
            { section: 'calls', source: 'store', value: 0.03 },
            { section: 'tasks', source: 'store', value: 0.4 },
            { section: 'overdue', source: 'store', value: 0.02 },
            { section: 'presentations', source: 'cache', value: 0.005 },
        ]);
    });

    it('несколько путей задач — mixed, всё из кэша — cache', () => {
        const tasks = { ms: 1, tasks: 5, history: 0 };
        expect(
            sourcesOf(
                timingsOf({ tasks: { ...tasks, source: 'база, Битрикс' } }),
            ).tasks,
        ).toBe('mixed');
        const cached = { ms: 1, source: KPI_DIGEST_SOURCES.cache };
        expect(
            observeDigestTimings(
                timingsOf({
                    records: cached,
                    calls: cached,
                    tasks,
                    overdueSource: KPI_DIGEST_SOURCES.cache,
                }),
            ),
        ).toBe('cache');
    });

    it('не считалось — части нет: «просрочено» и презентации по требованию', () => {
        expect(
            Object.keys(
                sourcesOf(
                    timingsOf({
                        overdueSource: undefined,
                        presentationsDeferred: true,
                    }),
                ),
            ),
        ).toEqual(['records', 'calls', 'tasks']);
    });

    it('чтения из Битрикса: задачи нашей базы в счётчик не идут', async () => {
        observeDigestTimings(timingsOf());
        expect(await metricRows(KPI_METRIC.digestBitrixReads)).toEqual([]);
        const source = observeDigestTimings(
            timingsOf({
                tasks: {
                    ms: 9_000,
                    tasks: 412,
                    history: 118,
                    source: KPI_TASK_STORE_VALUE_SOURCE.bitrix,
                },
                presentationsStats: { requests: 7, cached: 3 },
            }),
        );
        expect(source).toBe('mixed');
        expect(await metricRows(KPI_METRIC.digestBitrixReads)).toEqual([
            { kind: 'tasks', value: 412 },
            { kind: 'task_history', value: 118 },
            { kind: 'presentation_requests', value: 7 },
        ]);
    });

    it('сбой метрик замер не роняет', () => {
        breakMetric(KPI_METRIC.digestSectionSeconds);
        breakMetric(KPI_METRIC.digestBitrixReads);
        expect(observeDigestTimings(timingsOf())).toBe('store');
    });
});
