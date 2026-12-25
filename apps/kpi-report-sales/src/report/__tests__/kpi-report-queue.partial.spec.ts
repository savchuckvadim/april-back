import type { ReportResultEnvelope } from '../cache/report-result-cache.service';
import type { GetCallingStatisticDto } from '../dto/calling-statistic.dto';
import type { ReportGetRequestDto } from '../dto/kpi-report-request.dto';
import type { ReportKpiJob } from '../dto/report-kpi.job.dto';
import { KpiReportQueueService } from '../services/kpi-report-queue.service';
import type { ReportData } from '../../shared/dto/kpi.dto';
import type { KpiReportPartialResult } from '../types/kpi-report-partial.type';
import {
    MemoryReportWaiters,
    notifierFor,
} from './fixtures/report-waiters.fixture';

/*
 * Режим queue KPI-отчёта по частям: конверт `partial` — не итог. Запрос с
 * progressive получает status partial (с планами, как ready), запрос без
 * флага — queued до итога; расчёт ставится в обоих случаях. Запрос, не
 * получивший итог, записывает сокет в набор ждущих ключа до постановки
 * задачи; итог из кэша — без записи.
 */

const DOMAIN = 'example.bitrix24.ru';
const RESULT_KEY = 'v3:result:2026-12-01_2026-12-23:1';
const AT = { app: 'kpi-report', domain: DOMAIN, resultKey: RESULT_KEY };
const FIXED_NOW = new Date(2026, 11, 23, 12, 0);
const ROWS = [{ id: 1 }] as unknown as ReportData[];
const PARTIAL: KpiReportPartialResult = {
    report: ROWS,
    dataAsOf: '2026-12-23T06:31:00.000Z',
    pending: ['tasks_overdue'],
};

type Envelope = ReportResultEnvelope<ReportData[], KpiReportPartialResult>;

const partialEnvelope: Envelope = {
    status: 'partial',
    data: PARTIAL,
    generatedAt: '2026-12-23T08:59:58.000Z',
};

const setup = (envelope: Envelope | null, plansByDay = false) => {
    const order: string[] = [];
    const jobs = {
        schedule: jest.fn<Promise<void>, [{ data: ReportKpiJob }]>(() => {
            order.push('schedule');
            return Promise.resolve();
        }),
    };
    const resultCache = {
        getEnvelope: jest.fn(() => Promise.resolve(envelope)),
        drop: jest.fn(() => Promise.resolve()),
    };
    const viewSettings = {
        readForReport: jest.fn(() => Promise.resolve({ view: {}, plansByDay })),
    };
    const plans = {
        attach: jest.fn(() =>
            Promise.resolve({
                plans: { from: '2026-12-01', to: '2026-12-23', users: [] },
            }),
        ),
    };
    const waiters = new MemoryReportWaiters();
    waiters.add.mockImplementation((at, socketId) => {
        order.push(`waiter ${socketId}`);
        waiters.of(at).add(socketId);
        return Promise.resolve();
    });
    const service = new KpiReportQueueService(
        jobs as never,
        resultCache as never,
        viewSettings as never,
        { isOn: jest.fn(() => Promise.resolve(false)) } as never,
        plans as never,
        notifierFor({ sendToClient: jest.fn() }, waiters),
    );
    const report = (extra: Partial<ReportGetRequestDto> = {}) =>
        service.report({
            domain: DOMAIN,
            filters: {
                dateFrom: '2026-12-01',
                dateTo: '2026-12-23',
                userIds: [],
                departament: [{ ID: '1', NAME: 'И', LAST_NAME: 'И' }],
                userFieldId: '',
                dateFieldId: '',
                actionFieldId: '',
                currentActions: {},
            },
            mode: 'queue',
            socketId: 'tab-2',
            ...extra,
        } as ReportGetRequestDto);
    const scheduled = () => jobs.schedule.mock.calls.map(([job]) => job.data);
    return {
        report,
        service,
        jobs,
        resultCache,
        waiters,
        plans,
        order,
        scheduled,
    };
};

describe('KpiReportQueueService: отчёт по частям', () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(FIXED_NOW);
    });
    afterEach(() => jest.useRealTimers());

    it('partial + progressive → status partial с предварительностью; расчёт ставится с флагом', async () => {
        const { report, scheduled } = setup(partialEnvelope);

        await expect(report({ progressive: true })).resolves.toEqual({
            status: 'partial',
            data: ROWS,
            requestKey: '2026-12-01|2026-12-23|1',
            generatedAt: '2026-12-23T08:59:58.000Z',
            closedPeriod: false,
            dataAsOf: '2026-12-23T06:31:00.000Z',
            pending: ['tasks_overdue'],
        });
        expect(scheduled()).toEqual([
            expect.objectContaining({ progressive: true }),
        ]);
    });

    it('partial без progressive (старый фронт) → queued до итога; расчёт ставится без флага', async () => {
        const { report, scheduled } = setup(partialEnvelope);

        await expect(report()).resolves.toEqual({
            status: 'queued',
            requestKey: '2026-12-01|2026-12-23|1',
        });
        const [job] = scheduled();
        expect(job.progressive).toBeUndefined();
    });

    it('промах кэша с progressive → queued (промежуточного ещё нет)', async () => {
        const { report } = setup(null);

        await expect(report({ progressive: true })).resolves.toMatchObject({
            status: 'queued',
        });
    });

    it('планы по дням — и у partial, как у ready', async () => {
        const { report, plans } = setup(partialEnvelope, true);

        await expect(report({ progressive: true })).resolves.toMatchObject({
            status: 'partial',
            plans: { from: '2026-12-01', to: '2026-12-23', users: [] },
        });
        expect(plans.attach).toHaveBeenCalledWith(
            DOMAIN,
            ['1'],
            '2026-12-01',
            '2026-12-23',
        );
    });

    it('«Пересчитать» при partial: конверт сносится, ответ queued — промежуточное прежнего расчёта не отдаётся', async () => {
        const { report, resultCache } = setup(partialEnvelope);

        await expect(
            report({ progressive: true, forceRefresh: true }),
        ).resolves.toMatchObject({ status: 'queued' });
        expect(resultCache.drop).toHaveBeenCalledWith(
            'kpi-report',
            DOMAIN,
            RESULT_KEY,
        );
        expect(resultCache.getEnvelope).not.toHaveBeenCalled();
    });

    it('сокет запроса — в набор ждущих ключа до постановки задачи', async () => {
        const { report, waiters, order } = setup(partialEnvelope);

        await report({ progressive: true });

        expect([...waiters.of(AT)]).toEqual(['tab-2']);
        expect(order).toEqual(['waiter tab-2', 'schedule']);
    });

    it('итог из кэша — сокет не записывается, задача не ставится', async () => {
        const { report, waiters, jobs } = setup({
            status: 'ready',
            data: ROWS,
            generatedAt: '2026-12-23T08:59:58.000Z',
        });

        await expect(report({ progressive: true })).resolves.toMatchObject({
            status: 'ready',
        });
        expect(waiters.add).not.toHaveBeenCalled();
        expect(jobs.schedule).not.toHaveBeenCalled();
    });

    it('статистика звонков: сокет запроса — в набор ждущих её ключа', async () => {
        const { service, waiters } = setup(null);

        await service.calling({
            domain: DOMAIN,
            filters: {
                dateFrom: '2026-12-01',
                dateTo: '2026-12-23',
                departament: [{ ID: '1', NAME: 'И', LAST_NAME: 'И' }],
            },
            mode: 'queue',
            socketId: 'tab-2',
        } as GetCallingStatisticDto);

        expect([
            ...waiters.of({
                app: 'calling-stat',
                domain: DOMAIN,
                resultKey: 'v1:result:2026-12-01_2026-12-23:1',
            }),
        ]).toEqual(['tab-2']);
    });
});
