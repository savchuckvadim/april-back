import {
    KPI_METRIC,
    KPI_REPORT_PHASE,
    KPI_SOURCE,
    type KpiSource,
} from '../kpi-metrics.const';
import { KpiReportPhases, timedKpiPhase } from '../kpi-report-phases';
import { combineKpiSources, kpiSourceOf } from '../kpi-source.util';
import { breakMetric, metricRows, resetMetrics } from './metric-rows.fixture';

const { store, bitrix, mixed, cache } = KPI_SOURCE;

describe('combineKpiSources: общий источник по частям', () => {
    it.each<[(KpiSource | null)[], KpiSource]>([
        [[store, store], store],
        [[bitrix, null], bitrix],
        [[store, bitrix], mixed],
        [[store, mixed], mixed],
        [[store, cache], store],
        [[cache, cache], cache],
        [[null], cache],
        [[], cache],
    ])('%p -> %s', (sources, expected) => {
        expect(combineKpiSources(sources)).toBe(expected);
    });
});

describe('этапы отчёта', () => {
    beforeEach(resetMetrics);
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('этап: время и источник по результату', async () => {
        jest.useFakeTimers();
        const phases = new KpiReportPhases();
        const rows = await timedKpiPhase(
            phases.listener,
            KPI_REPORT_PHASE.store,
            () => {
                jest.advanceTimersByTime(1_500);
                return Promise.resolve(null);
            },
            result => kpiSourceOf(result !== null),
        );
        expect(rows).toBeNull();
        expect(await metricRows(KPI_METRIC.reportPhaseSeconds, 'sum')).toEqual([
            { phase: 'store', source: 'bitrix', value: 1.5 },
        ]);
    });

    it('упавший этап не пишется, ошибка летит дальше', async () => {
        const listener = jest.fn();
        await expect(
            timedKpiPhase(listener, KPI_REPORT_PHASE.bitrixBatch, () =>
                Promise.reject(new Error('батч')),
            ),
        ).rejects.toThrow('батч');
        expect(listener).not.toHaveBeenCalled();
    });

    it('источник отчёта: показатели и «Просрочено (задачи)» вместе', () => {
        const withOverdue = (source: KpiSource) => {
            const phases = new KpiReportPhases();
            phases.listener(KPI_REPORT_PHASE.tasksOverdue, source, 10);
            return phases;
        };
        expect(new KpiReportPhases().source(true)).toBe(store);
        expect(new KpiReportPhases().source(false)).toBe(bitrix);
        expect(withOverdue(store).source(true)).toBe(store);
        expect(withOverdue(bitrix).source(true)).toBe(mixed);
        expect(withOverdue(bitrix).source(false)).toBe(bitrix);
    });

    it('«К исполнению» пришло из Битрикса: отчёт из хранилища — mixed', () => {
        const phases = new KpiReportPhases();
        phases.listener(KPI_REPORT_PHASE.store, mixed, 10);
        expect(phases.source(true)).toBe(mixed);
        phases.listener(KPI_REPORT_PHASE.tasksOverdue, store, 10);
        expect(phases.source(true)).toBe(mixed);
    });

    it('сбой метрики этап не роняет', async () => {
        breakMetric(KPI_METRIC.reportPhaseSeconds);
        await expect(
            timedKpiPhase(
                new KpiReportPhases().listener,
                KPI_REPORT_PHASE.extras,
                () => Promise.resolve(5),
            ),
        ).resolves.toBe(5);
    });
});
