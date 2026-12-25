import type { Job } from 'bull';
import {
    CALL_CLASS,
    getCallContext,
    type CallContext,
} from '@lib/core/call-context';
import { SalesKpiReportQueueProcessor } from '../queue/kpi-report.processor';
import {
    KPI_REPORT_CALL_SOURCES,
    KPI_REPORT_WS_EVENTS,
} from '../constants/report-queue.const';
import type {
    CallingStatisticJob,
    ReportKpiJob,
} from '../dto/report-kpi.job.dto';
import {
    MemoryReportWaiters,
    notifierFor,
} from './fixtures/report-waiters.fixture';

const mockReportInit = jest.fn();
const mockGenerateKpiReport = jest.fn();
const mockTruncatedCells = jest.fn(() => ['1:call_due']);
const mockComputedFromStore = jest.fn(() => false);
const mockCallingGet = jest.fn();

jest.mock('../use-cases/kpi-report.use-case', () => ({
    ReportKpiUseCase: jest.fn().mockImplementation(() => ({
        init: mockReportInit,
        generateKpiReport: mockGenerateKpiReport,
        truncatedCells: mockTruncatedCells,
        computedFromStore: mockComputedFromStore,
    })),
}));
jest.mock('../use-cases/kpi-calling-statistic.use-case', () => ({
    CallingStatisticUseCase: jest.fn().mockImplementation(() => ({
        get: mockCallingGet,
        computedFromStore: () => false,
    })),
}));

const DOMAIN = 'example.bitrix24.ru';
const SOCKET_ID = 'socket-1';
/** «Сейчас» воркера: 25.11.2026 (часы сервера). */
const FIXED_NOW = new Date(2026, 10, 25, 12, 0);

const createProcessor = (recounting = false) => {
    const ws = { sendToClient: jest.fn() };
    const pbx = {
        init: jest.fn(() => Promise.resolve({ bitrix: { api: {} } })),
    };
    /** Кэш обычной задачи — с защитой от записи поверх пересчёта. */
    const guardedCache = { guardedFor: 'обычная задача' };
    const resultCache = {
        setError: jest.fn(() => Promise.resolve()),
        guarded: jest.fn<typeof guardedCache, [() => Promise<boolean>]>(
            () => guardedCache,
        ),
    };
    const recounts = {
        renew: jest.fn(() => Promise.resolve()),
        release: jest.fn(() => Promise.resolve()),
        supersedes: jest.fn(() => Promise.resolve(recounting)),
    };
    const dayStoreChecks = {
        enqueueFromReport: jest.fn(() => Promise.resolve(null)),
    };
    const dayStore = { isOn: jest.fn(() => Promise.resolve(false)) };
    const plans = {
        attach: jest.fn(() =>
            Promise.resolve({
                plans: { from: '2026-10-01', to: '2026-10-31', users: [] },
            }),
        ),
    };
    const taskStore = { begin: jest.fn() };
    const waiters = new MemoryReportWaiters();
    const processor = new SalesKpiReportQueueProcessor(
        notifierFor(ws, waiters),
        pbx as never,
        resultCache as never,
        dayStoreChecks as never,
        dayStore as never,
        recounts as never,
        plans as never,
        taskStore as never,
    );
    return {
        processor,
        plans,
        ws,
        pbx,
        resultCache,
        guardedCache,
        recounts,
        dayStoreChecks,
        dayStore,
        taskStore,
        waiters,
    };
};

const reportJob = (
    dateFrom: string,
    dateTo: string,
    withSocket = true,
): Job<ReportKpiJob> =>
    ({
        data: {
            domain: DOMAIN,
            filters: { dateFrom, dateTo, departament: [] },
            socketId: withSocket ? SOCKET_ID : undefined,
            requestKey: `${dateFrom}|${dateTo}|all`,
            resultKey: `v3:result:${dateFrom}_${dateTo}:all`,
        },
        opts: { attempts: 2 },
        attemptsMade: 0,
    }) as unknown as Job<ReportKpiJob>;

const callingJob = (
    dateFrom: string,
    dateTo: string,
): Job<CallingStatisticJob> =>
    ({
        data: {
            domain: DOMAIN,
            filters: { dateFrom, dateTo, departament: [] },
            socketId: SOCKET_ID,
            requestKey: `${dateFrom}|${dateTo}|all`,
            resultKey: `v1:result:${dateFrom}_${dateTo}:all`,
        },
        opts: { attempts: 2 },
        attemptsMade: 0,
    }) as unknown as Job<CallingStatisticJob>;

describe('SalesKpiReportQueueProcessor (WS-события готовности)', () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(FIXED_NOW);
        mockReportInit.mockReset();
        mockGenerateKpiReport.mockReset();
        mockCallingGet.mockReset();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('kpi-report:done несёт generatedAt и closedPeriod=true для закрытого периода', async () => {
        const { processor, ws } = createProcessor();
        mockGenerateKpiReport.mockResolvedValue([{ id: 1 }]);

        await processor.handleReport(reportJob('2026-10-01', '2026-10-31'));

        expect(ws.sendToClient).toHaveBeenCalledWith(SOCKET_ID, {
            event: KPI_REPORT_WS_EVENTS.REPORT_DONE,
            data: {
                requestKey: '2026-10-01|2026-10-31|all',
                data: [{ id: 1 }],
                generatedAt: FIXED_NOW.toISOString(),
                closedPeriod: true,
            },
        });
    });

    it('планы по дням выключены (нет флага в задаче) — событие без plans, сервис планов не вызывается', async () => {
        const { processor, plans } = createProcessor();
        mockGenerateKpiReport.mockResolvedValue([{ id: 1 }]);

        await processor.handleReport(reportJob('2026-10-01', '2026-10-31'));

        expect(plans.attach).not.toHaveBeenCalled();
    });

    it('планы по дням включены (флаг задачи) — в событии «готово» готовые планы периода', async () => {
        const { processor, ws, plans } = createProcessor();
        mockGenerateKpiReport.mockResolvedValue([{ id: 1 }]);
        const job = reportJob('2026-10-01', '2026-10-31');
        job.data.plansByDay = true;
        job.data.filters.departament = [
            { ID: '7', NAME: 'И', LAST_NAME: 'И' },
        ] as never;

        await processor.handleReport(job);

        expect(plans.attach).toHaveBeenCalledWith(
            DOMAIN,
            ['7'],
            '2026-10-01',
            '2026-10-31',
        );
        expect(ws.sendToClient).toHaveBeenCalledWith(SOCKET_ID, {
            event: KPI_REPORT_WS_EVENTS.REPORT_DONE,
            data: expect.objectContaining({
                plans: { from: '2026-10-01', to: '2026-10-31', users: [] },
            }) as Record<string, unknown>,
        });
    });

    it('после отправки результата ставит сверку с хранилищем с неполными ячейками отчёта', async () => {
        const { processor, ws, dayStoreChecks } = createProcessor();
        mockGenerateKpiReport.mockResolvedValue([{ id: 1 }]);

        await processor.handleReport(reportJob('2026-10-01', '2026-10-31'));

        expect(ws.sendToClient).toHaveBeenCalled();
        expect(dayStoreChecks.enqueueFromReport).toHaveBeenCalledWith({
            domain: DOMAIN,
            filters: {
                dateFrom: '2026-10-01',
                dateTo: '2026-10-31',
                departament: [],
            },
            report: [{ id: 1 }],
            view: expect.objectContaining({ dueEnabled: false }) as Record<
                string,
                unknown
            >,
            truncated: ['1:call_due'],
        });
    });

    it('сбой постановки сверки не роняет отчёт', async () => {
        const { processor, ws, dayStoreChecks } = createProcessor();
        mockGenerateKpiReport.mockResolvedValue([]);
        dayStoreChecks.enqueueFromReport.mockRejectedValue(
            new Error('Redis недоступен'),
        );

        await expect(
            processor.handleReport(reportJob('2026-10-01', '2026-10-31')),
        ).resolves.toBeUndefined();
        expect(ws.sendToClient).toHaveBeenCalled();
    });

    it('kpi-report:done для периода в текущем месяце — closedPeriod=false', async () => {
        const { processor, ws } = createProcessor();
        mockGenerateKpiReport.mockResolvedValue([]);

        await processor.handleReport(reportJob('2026-11-01', '2026-11-25'));

        expect(ws.sendToClient).toHaveBeenCalledWith(
            SOCKET_ID,
            expect.objectContaining({
                event: KPI_REPORT_WS_EVENTS.REPORT_DONE,
                data: expect.objectContaining({
                    closedPeriod: false,
                    generatedAt: FIXED_NOW.toISOString(),
                }) as Record<string, unknown>,
            }) as Record<string, unknown>,
        );
    });

    it('kpi-report:calling-statistic:done несёт generatedAt и closedPeriod', async () => {
        const { processor, ws } = createProcessor();
        mockCallingGet.mockResolvedValue([{ userName: 'И' }]);

        await processor.handleCallingStatistic(
            callingJob('2026-09-01', '2026-09-30'),
        );

        expect(ws.sendToClient).toHaveBeenCalledWith(SOCKET_ID, {
            event: KPI_REPORT_WS_EVENTS.CALLING_DONE,
            data: {
                requestKey: '2026-09-01|2026-09-30|all',
                data: [{ userName: 'И' }],
                generatedAt: FIXED_NOW.toISOString(),
                closedPeriod: true,
            },
        });
    });

    it('флаги вида отчёта из задачи уходят в use-case; без флагов — выключено', async () => {
        const { processor, pbx, resultCache, dayStore, taskStore } =
            createProcessor();
        mockGenerateKpiReport.mockResolvedValue([]);

        await processor.handleReport(reportJob('2026-10-01', '2026-10-31'));
        expect(mockReportInit).toHaveBeenLastCalledWith(
            DOMAIN,
            pbx,
            // Режим хранилища не on — кэш как раньше, без защиты пересчёта.
            resultCache,
            {
                dueEnabled: false,
                decisionCallsEnabled: false,
                tasksOverdueEnabled: false,
                takenToWorkEnabled: false,
                takenToWorkCommerceTypes: ['commerc', 'ip', 'fiz', 'layer'],
                sentToDecisionEnabled: false,
                tagColumns: [],
                clientTypeSplit: [],
                clientTypeCommerceMerge: false,
            },
            dayStore,
            taskStore,
        );

        const dueJob = reportJob('2026-10-01', '2026-10-31');
        Object.assign(dueJob.data, {
            dueEnabled: true,
            decisionCallsEnabled: true,
            resultKey: 'v3:result:2026-10-01_2026-10-31:all:due:dc',
        });
        await processor.handleReport(dueJob);
        expect(mockReportInit).toHaveBeenLastCalledWith(
            DOMAIN,
            pbx,
            resultCache,
            {
                dueEnabled: true,
                decisionCallsEnabled: true,
                tasksOverdueEnabled: false,
                takenToWorkEnabled: false,
                takenToWorkCommerceTypes: ['commerc', 'ip', 'fiz', 'layer'],
                sentToDecisionEnabled: false,
                tagColumns: [],
                clientTypeSplit: [],
                clientTypeCommerceMerge: false,
            },
            dayStore,
            taskStore,
        );
    });

    it('без socketId событие не отправляется (поллинг)', async () => {
        const { processor, ws } = createProcessor();
        mockGenerateKpiReport.mockResolvedValue([]);

        await processor.handleReport(
            reportJob('2026-10-01', '2026-10-31', false),
        );

        expect(ws.sendToClient).not.toHaveBeenCalled();
    });

    it('финальная ошибка: error-конверт и kpi-report:error без изменений формата, исключение пробрасывается', async () => {
        const { processor, ws, resultCache } = createProcessor();
        mockGenerateKpiReport.mockRejectedValue(new Error('сбой Битрикса'));
        const job = reportJob('2026-10-01', '2026-10-31');
        Object.assign(job, { attemptsMade: 1 });

        await expect(processor.handleReport(job)).rejects.toThrow(
            'сбой Битрикса',
        );

        expect(resultCache.setError).toHaveBeenCalledWith(
            'kpi-report',
            DOMAIN,
            'v3:result:2026-10-01_2026-10-31:all',
            'сбой Битрикса',
            120,
        );
        expect(ws.sendToClient).toHaveBeenCalledWith(SOCKET_ID, {
            event: KPI_REPORT_WS_EVENTS.REPORT_ERROR,
            data: {
                requestKey: '2026-10-01|2026-10-31|all',
                message: 'сбой Битрикса',
            },
        });
    });

    it('режим хранилища: use-case получает источник и «Пересчитать» из задачи; отчёт из хранилища не сверяется', async () => {
        const { processor, dayStore, dayStoreChecks } = createProcessor();
        mockGenerateKpiReport.mockResolvedValue([{ id: 1 }]);
        mockComputedFromStore.mockReturnValueOnce(true);
        const job = reportJob('2026-10-01', '2026-10-31');
        Object.assign(job.data, { forceRefresh: true, dayStore: true });

        await processor.handleReport(job);

        const initArgs = mockReportInit.mock.calls[0] as unknown[];
        expect(initArgs[4]).toBe(dayStore);
        expect(mockGenerateKpiReport).toHaveBeenCalledWith(
            expect.anything(),
            expect.any(Date),
            {
                forceRefresh: true,
                dayStore: true,
                topUpWait: 'long',
                // Время этапов — в метрики.
                onPhase: expect.any(Function) as () => void,
            },
        );
        expect(dayStoreChecks.enqueueFromReport).not.toHaveBeenCalled();
    });

    it('режим on, «Пересчитать»: кэш без защиты, своя отметка продлевается при старте и снимается по готовности', async () => {
        const { processor, resultCache, recounts, ws } = createProcessor();
        mockGenerateKpiReport.mockResolvedValue([]);
        const job = reportJob('2026-10-01', '2026-10-31');
        Object.assign(job, { id: 'k:force' });
        Object.assign(job.data, { forceRefresh: true, dayStore: true });

        await processor.handleReport(job);

        const initArgs = mockReportInit.mock.calls[0] as unknown[];
        expect(initArgs[2]).toBe(resultCache);
        const at = {
            app: 'kpi-report',
            domain: DOMAIN,
            resultKey: 'v3:result:2026-10-01_2026-10-31:all',
        };
        expect(recounts.renew).toHaveBeenCalledWith(at, 'k:force');
        expect(recounts.release).toHaveBeenCalledWith(at, 'k:force');
        expect(ws.sendToClient).toHaveBeenCalled();
    });

    it('режим on, обычная задача при пересчёте: кэш под защитой, «готово» и сверка не шлются — итог за пересчётом', async () => {
        const { processor, resultCache, recounts, ws, dayStoreChecks } =
            createProcessor(true);
        mockGenerateKpiReport.mockResolvedValue([]);
        const job = reportJob('2026-10-01', '2026-10-31');
        Object.assign(job.data, { dayStore: true });

        await processor.handleReport(job);

        // Защита кэша спрашивает ту же отметку.
        const superseded = resultCache.guarded.mock.calls[0][0];
        await expect(superseded()).resolves.toBe(true);
        expect(recounts.supersedes).toHaveBeenCalledWith(
            {
                app: 'kpi-report',
                domain: DOMAIN,
                resultKey: 'v3:result:2026-10-01_2026-10-31:all',
            },
            expect.any(Number),
        );
        expect(ws.sendToClient).not.toHaveBeenCalled();
        expect(dayStoreChecks.enqueueFromReport).not.toHaveBeenCalled();
        expect(recounts.release).not.toHaveBeenCalled();
    });

    it('режим on, обычная задача упала окончательно при пересчёте — error-конверт не пишется', async () => {
        const { processor, resultCache, ws } = createProcessor(true);
        mockGenerateKpiReport.mockRejectedValue(new Error('сбой Битрикса'));
        const job = reportJob('2026-10-01', '2026-10-31');
        Object.assign(job, { attemptsMade: 1 });
        Object.assign(job.data, { dayStore: true });

        await expect(processor.handleReport(job)).rejects.toThrow(
            'сбой Битрикса',
        );
        expect(resultCache.setError).not.toHaveBeenCalled();
        expect(ws.sendToClient).not.toHaveBeenCalled();
    });

    it('режим не on: отметки пересчёта не читаются и не трогаются — как раньше', async () => {
        const { processor, recounts, ws } = createProcessor(true);
        mockGenerateKpiReport.mockResolvedValue([]);
        const job = reportJob('2026-10-01', '2026-10-31');
        Object.assign(job.data, { forceRefresh: true });

        await processor.handleReport(job);
        await processor.handleReport(reportJob('2026-10-01', '2026-10-31'));

        expect(recounts.supersedes).not.toHaveBeenCalled();
        expect(recounts.renew).not.toHaveBeenCalled();
        expect(recounts.release).not.toHaveBeenCalled();
        expect(ws.sendToClient).toHaveBeenCalledTimes(2);
    });

    it('статистика звонков: источник хранилища и «Пересчитать» — в use-case', async () => {
        const { processor } = createProcessor();
        mockCallingGet.mockResolvedValue([]);
        const job = callingJob('2026-10-01', '2026-10-31');
        Object.assign(job.data, { forceRefresh: true });

        await processor.handleCallingStatistic(job);

        expect(mockCallingGet).toHaveBeenCalledWith(
            { domain: DOMAIN, filters: job.data.filters },
            { forceRefresh: true, dayStore: false, topUpWait: 'long' },
        );
    });
});

describe('SalesKpiReportQueueProcessor: класс вызовов Битрикса', () => {
    beforeEach(() => {
        mockReportInit.mockReset();
        mockGenerateKpiReport.mockReset();
        mockCallingGet.mockReset();
    });

    it('отчёт и звонки — фон, как на проде (интерактив — только чтение задач на пути хранилища)', async () => {
        const { processor } = createProcessor();
        const seen: CallContext[] = [];
        const record = () => {
            seen.push({ ...getCallContext() });
            return Promise.resolve([]);
        };
        mockGenerateKpiReport.mockImplementation(record);
        mockCallingGet.mockImplementation(record);

        await processor.handleReport(reportJob('2026-10-01', '2026-10-31'));
        await processor.handleCallingStatistic(
            callingJob('2026-10-01', '2026-10-31'),
        );

        expect(seen).toHaveLength(2);
        for (const context of seen) {
            expect(context.callClass).toBe(CALL_CLASS.background);
            expect(context.requestTimeoutMs).toBeUndefined();
        }
    });

    it('отчёт и звонки подписаны источником и помечены «ждёт человек»', async () => {
        const { processor } = createProcessor();
        const seen: CallContext[] = [];
        const record = () => {
            seen.push({ ...getCallContext() });
            return Promise.resolve([]);
        };
        mockGenerateKpiReport.mockImplementation(record);
        mockCallingGet.mockImplementation(record);

        await processor.handleReport(reportJob('2026-10-01', '2026-10-31'));
        await processor.handleCallingStatistic(
            callingJob('2026-10-01', '2026-10-31'),
        );

        expect(seen.map(context => context.source)).toEqual([
            KPI_REPORT_CALL_SOURCES.report,
            KPI_REPORT_CALL_SOURCES.calling,
        ]);
        for (const context of seen) {
            expect(context.awaitedByPerson).toBe(true);
            expect(context.source).not.toBe('unmarked');
        }
    });

    it('соседняя работа вне задачи отчёта признака не получает', async () => {
        const { processor } = createProcessor();
        mockGenerateKpiReport.mockResolvedValue([]);

        await processor.handleReport(reportJob('2026-10-01', '2026-10-31'));

        expect(getCallContext().awaitedByPerson).toBeUndefined();
        expect(getCallContext().source).toBe('unmarked');
    });
});
