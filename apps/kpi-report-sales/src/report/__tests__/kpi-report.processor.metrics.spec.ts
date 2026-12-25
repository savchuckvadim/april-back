import { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import {
    KPI_METRIC,
    KPI_REPORT_PHASE,
    KPI_SOURCE,
    type KpiSource,
} from '../../shared/metrics';
import {
    breakMetric,
    metricRows,
    resetMetrics,
} from '../../shared/metrics/__tests__/metric-rows.fixture';
import { SalesKpiReportQueueProcessor } from '../queue/kpi-report.processor';
import type { KpiReportRequest } from '../types/kpi-report-request.type';
import {
    MemoryReportWaiters,
    notifierFor,
} from './fixtures/report-waiters.fixture';

/** Метрики воркера отчёта и звонков: метки, исходы, сбой метрик. */
const mockGenerate = jest.fn<
    Promise<unknown>,
    [unknown, Date, KpiReportRequest]
>();
const mockFromStore = jest.fn(() => true);

jest.mock('../use-cases/kpi-report.use-case', () => ({
    ReportKpiUseCase: jest.fn().mockImplementation(() => ({
        init: jest.fn(),
        generateKpiReport: mockGenerate,
        truncatedCells: () => [],
        computedFromStore: mockFromStore,
    })),
}));
jest.mock('../use-cases/kpi-calling-statistic.use-case', () => ({
    CallingStatisticUseCase: jest.fn().mockImplementation(() => ({
        get: jest.fn(() => Promise.resolve([])),
        computedFromStore: mockFromStore,
    })),
}));

const DOMAIN = 'metrics-spec.bitrix24.ru';
const ROWS = [{ id: 1 }];

const setup = (recounting = false) => {
    const ws = { sendToClient: jest.fn(), isConnected: () => true };
    const processor = new SalesKpiReportQueueProcessor(
        notifierFor(ws, new MemoryReportWaiters()),
        {
            init: jest.fn(() => Promise.resolve({ bitrix: { api: {} } })),
        } as never,
        {
            setError: jest.fn(() => Promise.resolve()),
            guarded: jest.fn(() => ({})),
        } as never,
        { enqueueFromReport: jest.fn(() => Promise.resolve(null)) } as never,
        {} as never,
        {
            renew: jest.fn(() => Promise.resolve()),
            release: jest.fn(() => Promise.resolve()),
            supersedes: jest.fn(() => Promise.resolve(recounting)),
        } as never,
        {} as never,
        {} as never,
    );
    const job = {
        id: 'kpi-report:1',
        data: {
            domain: DOMAIN,
            filters: {
                dateFrom: '2026-12-01',
                dateTo: '2026-12-23',
                departament: [],
            },
            socketId: 'tab-1',
            requestKey: 'k',
            resultKey: 'v3:result:k',
            dayStore: true,
            progressive: true,
        },
        opts: { attempts: 1 },
        attemptsMade: 0,
        timestamp: Date.now() - 3_000,
        processedOn: Date.now(),
    } as unknown as Job<never>;
    return { processor, job, ws };
};

/** Расчёт: этапы, промежуточный ответ, итог. */
const generateWith =
    (overdue: KpiSource) =>
    async (_: unknown, __: Date, request: KpiReportRequest) => {
        request.onPhase?.(KPI_REPORT_PHASE.store, KPI_SOURCE.store, 700);
        request.onPhase?.(KPI_REPORT_PHASE.tasksOverdue, overdue, 9_000);
        await request.onPartial?.(
            { report: [], dataAsOf: null, pending: [] },
            new Date(),
        );
        return ROWS;
    };

describe('SalesKpiReportQueueProcessor: метрики', () => {
    beforeEach(() => {
        resetMetrics();
        for (const level of ['log', 'warn', 'error'] as const) {
            jest.spyOn(Logger.prototype, level).mockImplementation();
        }
        mockFromStore.mockReturnValue(true);
    });

    afterEach(() => jest.restoreAllMocks());

    it('отчёт из хранилища, задачи из Битрикса — mixed, этапы — по местам', async () => {
        mockGenerate.mockImplementation(generateWith(KPI_SOURCE.bitrix));
        const { processor, job } = setup();
        await processor.handleReport(job);
        expect(await metricRows(KPI_METRIC.jobSeconds, 'count')).toEqual([
            { job: 'report', source: 'mixed', domain: DOMAIN, value: 1 },
        ]);
        expect(await metricRows(KPI_METRIC.jobsTotal)).toEqual([
            { job: 'report', outcome: 'ok', domain: DOMAIN, value: 1 },
        ]);
        expect(await metricRows(KPI_METRIC.reportPhaseSeconds, 'sum')).toEqual([
            { phase: 'store', source: 'store', value: 0.7 },
            { phase: 'tasks_overdue', source: 'bitrix', value: 9 },
        ]);
        // Первые цифры — одни на задачу и вместе с ожиданием в очереди.
        const [first] = await metricRows(KPI_METRIC.firstNumbersSeconds, 'sum');
        expect(first).toMatchObject({ job: 'report', domain: DOMAIN });
        expect(first.value).toBeGreaterThanOrEqual(3);
        expect(
            await metricRows(KPI_METRIC.firstNumbersSeconds, 'count'),
        ).toEqual([{ job: 'report', domain: DOMAIN, value: 1 }]);
    });

    it.each([
        [true, 'store'],
        [false, 'bitrix'],
    ])('статистика звонков: из хранилища %s -> %s', async (stored, source) => {
        mockFromStore.mockReturnValue(stored);
        const { processor, job } = setup();
        await processor.handleCallingStatistic(job);
        expect(await metricRows(KPI_METRIC.jobSeconds, 'count')).toEqual([
            { job: 'calling', source, domain: DOMAIN, value: 1 },
        ]);
    });

    it('задача устарела («Пересчитать» новее) — superseded, первых цифр нет', async () => {
        mockGenerate.mockImplementation(generateWith(KPI_SOURCE.store));
        const { processor, job } = setup(true);
        await processor.handleReport(job);
        expect(await metricRows(KPI_METRIC.jobsTotal)).toEqual([
            expect.objectContaining({ outcome: 'superseded', value: 1 }),
        ]);
        expect(
            await metricRows(KPI_METRIC.firstNumbersSeconds, 'count'),
        ).toEqual([]);
    });

    it('расчёт упал — failed, исключение то же', async () => {
        mockGenerate.mockRejectedValue(new Error('сбой Битрикса'));
        const { processor, job } = setup();
        await expect(processor.handleReport(job)).rejects.toThrow(
            'сбой Битрикса',
        );
        expect(await metricRows(KPI_METRIC.jobsTotal)).toEqual([
            expect.objectContaining({ outcome: 'failed', value: 1 }),
        ]);
    });

    it('сбой всех метрик отчёт не роняет: «готово» ушло', async () => {
        breakMetric(KPI_METRIC.jobsTotal);
        breakMetric(KPI_METRIC.jobSeconds);
        breakMetric(KPI_METRIC.firstNumbersSeconds);
        breakMetric(KPI_METRIC.reportPhaseSeconds);
        mockGenerate.mockImplementation(generateWith(KPI_SOURCE.store));
        const { processor, job, ws } = setup();
        await expect(processor.handleReport(job)).resolves.toBeUndefined();
        expect(ws.sendToClient).toHaveBeenLastCalledWith(
            'tab-1',
            expect.objectContaining({ event: 'kpi-report:done' }),
        );
    });
});
