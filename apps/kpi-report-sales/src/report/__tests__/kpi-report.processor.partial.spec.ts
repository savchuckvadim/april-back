import { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import { SalesKpiReportQueueProcessor } from '../queue/kpi-report.processor';
import { KPI_REPORT_WS_EVENTS } from '../constants/report-queue.const';
import type {
    CallingStatisticJob,
    ReportKpiJob,
} from '../dto/report-kpi.job.dto';
import type { KpiReportRequest } from '../types/kpi-report-request.type';
import type { KpiReportPartialResult } from '../types/kpi-report-partial.type';
import {
    MemoryReportWaiters,
    notifierFor,
} from './fixtures/report-waiters.fixture';

/*
 * Воркер отчёта по частям и «готово» всем вкладкам: промежуточный ответ
 * уходит kpi-report:partial (тело как у done) всем сокетам, ждущим ключ, —
 * только задаче с progressive и только если она не устарела; итог — done
 * всем, после чего набор пуст; ошибка и звонки — тоже всем ждущим.
 */

const mockGenerateKpiReport = jest.fn<
    Promise<unknown>,
    [unknown, Date, KpiReportRequest]
>();
const mockCallingGet = jest.fn<Promise<unknown>, unknown[]>();

jest.mock('../use-cases/kpi-report.use-case', () => ({
    ReportKpiUseCase: jest.fn().mockImplementation(() => ({
        init: jest.fn(),
        generateKpiReport: mockGenerateKpiReport,
        truncatedCells: () => [],
        computedFromStore: () => true,
    })),
}));
jest.mock('../use-cases/kpi-calling-statistic.use-case', () => ({
    CallingStatisticUseCase: jest.fn().mockImplementation(() => ({
        get: mockCallingGet,
        computedFromStore: () => false,
    })),
}));

const DOMAIN = 'example.bitrix24.ru';
const RESULT_KEY = 'v3:result:2026-12-01_2026-12-23:1:ds';
const REQUEST_KEY = '2026-12-01|2026-12-23|1';
const AT = { app: 'kpi-report', domain: DOMAIN, resultKey: RESULT_KEY };
const FIXED_NOW = new Date('2026-12-23T09:00:00.000Z');
/** Время записи конверта partial — раньше отправки WS (FIXED_NOW). */
const WRITTEN_AT = new Date('2026-12-23T08:59:59.700Z');
const ROWS = [{ id: 1 }];
const PARTIAL: KpiReportPartialResult = {
    report: [{ id: 1, partial: true }] as never,
    dataAsOf: '2026-12-23T06:31:00.000Z',
    pending: ['tasks_overdue'],
};

const setup = (
    options: { recounting?: boolean; plansByDay?: boolean } = {},
) => {
    const ws = { sendToClient: jest.fn(), isConnected: () => true };
    const waiters = new MemoryReportWaiters();
    const plans = {
        attach: jest.fn<Promise<{ plans?: unknown }>, unknown[]>(() =>
            Promise.resolve({
                plans: { from: '2026-12-01', to: '2026-12-23', users: [] },
            }),
        ),
    };
    const resultCache = {
        setError: jest.fn(() => Promise.resolve()),
        guarded: jest.fn(() => ({})),
    };
    const recounts = {
        renew: jest.fn(() => Promise.resolve()),
        release: jest.fn(() => Promise.resolve()),
        supersedes: jest.fn(() => Promise.resolve(options.recounting === true)),
    };
    const processor = new SalesKpiReportQueueProcessor(
        notifierFor(ws, waiters),
        {
            init: jest.fn(() => Promise.resolve({ bitrix: { api: {} } })),
        } as never,
        resultCache as never,
        { enqueueFromReport: jest.fn() } as never,
        {} as never,
        recounts as never,
        plans as never,
        {} as never,
    );
    const job = (data: Partial<ReportKpiJob> = {}): Job<ReportKpiJob> =>
        ({
            id: 'kpi-report:1',
            data: {
                domain: DOMAIN,
                filters: {
                    dateFrom: '2026-12-01',
                    dateTo: '2026-12-23',
                    departament: [{ ID: '1' }],
                },
                socketId: 'tab-1',
                requestKey: REQUEST_KEY,
                resultKey: RESULT_KEY,
                dayStore: true,
                ...(options.plansByDay ? { plansByDay: true } : {}),
                ...data,
            },
            opts: { attempts: 2 },
            attemptsMade: 0,
            processedOn: FIXED_NOW.getTime(),
        }) as unknown as Job<ReportKpiJob>;
    const sentTo = () =>
        (ws.sendToClient.mock.calls as [string, { event: string }][]).map(
            ([socket, message]) => `${socket} ${message.event}`,
        );
    const message = (index: number) =>
        (ws.sendToClient.mock.calls as [string, { data: unknown }][])[index][1]
            .data;
    return {
        processor,
        job,
        waiters,
        plans,
        resultCache,
        recounts,
        sentTo,
        message,
    };
};

/** Расчёт, который отдаёт промежуточные ответы (по умолчанию один), а потом итог. */
const withPartial = (count = 1) =>
    mockGenerateKpiReport.mockImplementation(
        async (_filters, _now, request) => {
            for (let index = 0; index < count; index += 1) {
                await request.onPartial?.(PARTIAL, WRITTEN_AT);
            }
            return ROWS;
        },
    );

describe('SalesKpiReportQueueProcessor: отчёт по частям и «готово» всем вкладкам', () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(FIXED_NOW);
        mockGenerateKpiReport.mockReset();
        mockCallingGet.mockReset();
    });
    afterEach(() => jest.useRealTimers());

    it('progressive: partial всем ждущим ключа (тело как у done + dataAsOf, pending), потом done всем; набор пуст', async () => {
        const { processor, job, waiters, sentTo, message } = setup();
        withPartial();
        await waiters.add(AT, 'tab-1');
        await waiters.add(AT, 'tab-2');

        await processor.handleReport(job({ progressive: true }));

        expect(sentTo()).toEqual([
            'tab-1 kpi-report:partial',
            'tab-2 kpi-report:partial',
            'tab-1 kpi-report:done',
            'tab-2 kpi-report:done',
        ]);
        expect(message(0)).toEqual({
            requestKey: REQUEST_KEY,
            data: PARTIAL.report,
            // Время записи конверта, а не отправки: опрос отдаёт то же.
            generatedAt: WRITTEN_AT.toISOString(),
            closedPeriod: false,
            status: 'partial',
            dataAsOf: '2026-12-23T06:31:00.000Z',
            pending: ['tasks_overdue'],
        });
        expect(message(2)).toEqual({
            requestKey: REQUEST_KEY,
            data: ROWS,
            generatedAt: FIXED_NOW.toISOString(),
            closedPeriod: false,
        });
        expect([...waiters.of(AT)]).toEqual([]);
    });

    it('без progressive (старый фронт) — use-case не получает слушателя: только done', async () => {
        const { processor, job, sentTo } = setup();
        withPartial();

        await processor.handleReport(job());

        const [, , request] = mockGenerateKpiReport.mock.calls[0];
        expect(request.onPartial).toBeUndefined();
        expect(sentTo()).toEqual(['tab-1 kpi-report:done']);
    });

    it('строка журнала: первые цифры (хранилище на ЧЧ:ММ портала) и итог — от начала задачи', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { processor, job } = setup();
        const nowPlus = (ms: number) =>
            jest.setSystemTime(FIXED_NOW.getTime() + ms);
        mockGenerateKpiReport.mockImplementation(
            async (_filters, _now, request) => {
                nowPlus(2_100);
                await request.onPartial?.(PARTIAL, WRITTEN_AT);
                nowPlus(48_000);
                return ROWS;
            },
        );

        await processor.handleReport(job({ progressive: true }));
        nowPlus(0);
        mockGenerateKpiReport.mockImplementation(() => {
            nowPlus(21_400);
            return Promise.resolve(ROWS);
        });
        await processor.handleReport(job());

        const lines = log.mock.calls.flatMap(([message]: unknown[]) =>
            typeof message === 'string' && message.startsWith('[report]')
                ? [message]
                : [],
        );
        expect(lines).toEqual([
            `[report] ${DOMAIN} 2026-12-01…2026-12-23: первые цифры за 2100 мс ` +
                '(хранилище на 09:31, без tasks_overdue), итог за 48000 мс',
            `[report] ${DOMAIN} 2026-12-01…2026-12-23: первые цифры за 21400 мс ` +
                '(свежие), итог за 21400 мс',
        ]);
        log.mockRestore();
    });

    it('обычная задача устарела («Пересчитать»): ни partial, ни done никому', async () => {
        const { processor, job, waiters, sentTo } = setup({ recounting: true });
        withPartial();
        await waiters.add(AT, 'tab-2');

        await processor.handleReport(job({ progressive: true }));

        expect(sentTo()).toEqual([]);
        // Ждущие остаются — итог им пришлёт задача пересчёта.
        expect([...waiters.of(AT)]).toEqual(['tab-2']);
    });

    it('«Пересчитать» нажали во время досылки: partial ушёл, итог обычной задачи — никому', async () => {
        const { processor, job, waiters, recounts, sentTo } = setup();
        withPartial();
        // Промежуточный — до нажатия, итог — после.
        recounts.supersedes
            .mockResolvedValueOnce(false)
            .mockResolvedValue(true);
        await waiters.add(AT, 'tab-2');

        await processor.handleReport(job({ progressive: true }));

        expect(sentTo()).toEqual([
            'tab-1 kpi-report:partial',
            'tab-2 kpi-report:partial',
        ]);
        // Ждущие остаются — итог им пришлёт задача пересчёта.
        expect([...waiters.of(AT)]).toEqual(['tab-2']);
    });

    it('планы по дням — в partial и done: промежуточные считают один раз на всех, итог — заново', async () => {
        const { processor, job, plans, message } = setup({ plansByDay: true });
        withPartial(2);

        await processor.handleReport(job({ progressive: true }));

        expect(plans.attach).toHaveBeenCalledTimes(2);
        expect(plans.attach).toHaveBeenNthCalledWith(
            2,
            DOMAIN,
            ['1'],
            '2026-12-01',
            '2026-12-23',
        );
        const plansField = {
            plans: { from: '2026-12-01', to: '2026-12-23', users: [] },
        };
        expect(message(0)).toMatchObject(plansField);
        expect(message(1)).toMatchObject(plansField);
        expect(message(2)).toMatchObject(plansField);
    });

    it('планы не посчитались к промежуточному — итог всё равно с планами (неудача не запоминается)', async () => {
        const { processor, job, plans, message } = setup({ plansByDay: true });
        withPartial();
        const fresh = {
            plans: { from: '2026-12-01', to: '2026-12-23', users: [] },
        };
        // Сбой сервиса планов attach гасит сам и отдаёт {}.
        plans.attach
            .mockImplementationOnce(() => Promise.resolve({}))
            .mockImplementationOnce(() => Promise.resolve(fresh));

        await processor.handleReport(job({ progressive: true }));

        expect(message(0)).not.toHaveProperty('plans');
        expect(message(1)).toMatchObject(fresh);
    });

    it('финальная ошибка — kpi-report:error всем ждущим ключа', async () => {
        const { processor, job, waiters, sentTo } = setup();
        mockGenerateKpiReport.mockRejectedValue(new Error('сбой Битрикса'));
        await waiters.add(AT, 'tab-2');
        const failing = job();
        Object.assign(failing, { attemptsMade: 1 });

        await expect(processor.handleReport(failing)).rejects.toThrow(
            'сбой Битрикса',
        );

        expect(sentTo()).toEqual([
            'tab-1 kpi-report:error',
            'tab-2 kpi-report:error',
        ]);
        expect([...waiters.of(AT)]).toEqual([]);
    });

    it('статистика звонков — done всем, кто ждёт её ключ', async () => {
        const { processor, waiters, sentTo } = setup();
        mockCallingGet.mockResolvedValue([]);
        const at = {
            app: 'calling-stat',
            domain: DOMAIN,
            resultKey: 'v1:result:2026-12-01_2026-12-23:1',
        };
        await waiters.add(at, 'tab-2');

        await processor.handleCallingStatistic({
            data: {
                domain: DOMAIN,
                filters: {
                    dateFrom: '2026-12-01',
                    dateTo: '2026-12-23',
                    departament: [],
                },
                socketId: 'tab-1',
                requestKey: REQUEST_KEY,
                resultKey: at.resultKey,
            },
            opts: { attempts: 2 },
            attemptsMade: 0,
        } as unknown as Job<CallingStatisticJob>);

        expect(sentTo()).toEqual([
            `tab-1 ${KPI_REPORT_WS_EVENTS.CALLING_DONE}`,
            `tab-2 ${KPI_REPORT_WS_EVENTS.CALLING_DONE}`,
        ]);
    });
});
