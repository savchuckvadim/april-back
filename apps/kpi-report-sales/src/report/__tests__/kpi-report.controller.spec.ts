import { BadRequestException } from '@nestjs/common';
import { KpiReportController } from '../controllers/kpi-report.controller';
import { KpiReportQueueService } from '../services/kpi-report-queue.service';
import { ReportJobScheduler } from '../services/report-job.scheduler';
import type { GetCallingStatisticDto } from '../dto/calling-statistic.dto';
import type { ReportGetRequestDto } from '../dto/kpi-report-request.dto';
import { QueueNames } from '@/modules/queue/constants/queue-names.enum';
import { JobNames } from '@/modules/queue/constants/job-names.enum';
import { notifierFor } from './fixtures/report-waiters.fixture';

const DOMAIN = 'example.bitrix24.ru';

/** Сужение union-ответа контроллера: в queue-режиме всегда конверт. */
const asEnvelope = <T>(result: T | unknown[]): T => {
    if (Array.isArray(result)) {
        throw new Error('ожидался конверт, пришёл легаси-массив');
    }
    return result;
};

const createMocks = () => {
    /** Флаги вида отчёта (аргумент — домен портала). */
    const read = jest.fn<
        Promise<{ dueEnabled: boolean; decisionCallsEnabled: boolean }>,
        [string]
    >(() =>
        Promise.resolve({ dueEnabled: false, decisionCallsEnabled: false }),
    );
    /** Планы по дням: по умолчанию выключены. */
    const plansByDay = { value: false };
    return {
        pbx: { init: jest.fn() },
        queue: {
            dispatch: jest.fn(() => Promise.resolve(undefined)),
            /** Задачи с этим jobId в очереди нет. */
            getJob: jest.fn(() => Promise.resolve(null)),
        },
        /** Отметка «идёт пересчёт»: по умолчанию нет. */
        recounts: {
            isMarked: jest.fn(() => Promise.resolve(false)),
            begin: jest.fn(() => Promise.resolve(undefined)),
            release: jest.fn(() => Promise.resolve(undefined)),
            generationOf: jest.fn(() => Promise.resolve(null)),
            releaseStale: jest.fn(() => Promise.resolve(undefined)),
        },
        resultCache: {
            getEnvelope: jest.fn(() => Promise.resolve(null)),
            drop: jest.fn(() => Promise.resolve(undefined)),
            setReady: jest.fn(),
            setError: jest.fn(),
        },
        /** Настройка портала «К исполнению»: по умолчанию выключена. */
        viewSettings: {
            read,
            /** Вид отчёта и планы по дням одним чтением — вид тот же, что у read. */
            readForReport: jest.fn(async (domain: string) => ({
                view: await read(domain),
                plansByDay: plansByDay.value,
            })),
        },
        plansByDay,
        /** Готовые планы периода (только при планах по дням). */
        plans: {
            attach: jest.fn(() =>
                Promise.resolve({
                    plans: { from: '2026-07-01', to: '2026-07-30', users: [] },
                }),
            ),
        },
        /** Режим хранилища показателей по дням: по умолчанию не `on`. */
        dayStore: { isOn: jest.fn(() => Promise.resolve(false)) },
    };
};

/** Порядок вызовов моков: удаление конверта должно идти до постановки задачи. */
const callOrder = (mock: jest.Mock): number =>
    mock.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY;

const createController = (mocks: ReturnType<typeof createMocks>) =>
    new KpiReportController(
        mocks.pbx as never,
        mocks.resultCache as never,
        mocks.viewSettings as never,
        mocks.dayStore as never,
        new KpiReportQueueService(
            new ReportJobScheduler(
                mocks.queue as never,
                mocks.recounts as never,
            ),
            mocks.resultCache as never,
            mocks.viewSettings as never,
            mocks.dayStore as never,
            mocks.plans as never,
            notifierFor({ sendToClient: jest.fn() }),
        ),
    );

const callingDto = (
    overrides: Partial<GetCallingStatisticDto> = {},
): GetCallingStatisticDto =>
    ({
        domain: DOMAIN,
        filters: {
            departament: [
                { ID: '2', NAME: 'П', LAST_NAME: 'П' },
                { ID: '1', NAME: 'И', LAST_NAME: 'И' },
            ],
            dateFrom: '2026-07-01',
            dateTo: '2026-07-30',
        },
        mode: 'queue',
        ...overrides,
    }) as GetCallingStatisticDto;

const reportDto = (
    overrides: Partial<ReportGetRequestDto> = {},
): ReportGetRequestDto =>
    ({
        domain: DOMAIN,
        filters: {
            dateFrom: '2026-07-01',
            dateTo: '2026-07-30',
            userIds: [],
            departament: [{ ID: '1', NAME: 'И', LAST_NAME: 'И' }],
            userFieldId: '',
            dateFieldId: '',
            actionFieldId: '',
            currentActions: {},
        },
        mode: 'queue',
        ...overrides,
    }) as ReportGetRequestDto;

/** «Сейчас» для границы закрытого периода: 25.11.2026 (часы сервера). */
const FIXED_NOW = new Date(2026, 10, 25, 12, 0);
const GENERATED_AT = '2026-11-12T07:40:12.000Z';

describe('KpiReportController (режим queue)', () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(FIXED_NOW);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('кэш-хит ready → мгновенный ответ с данными, датой расчёта и closedPeriod, без dispatch', async () => {
        const mocks = createMocks();
        mocks.resultCache.getEnvelope.mockResolvedValueOnce({
            status: 'ready',
            data: [{ id: 1 }],
            generatedAt: GENERATED_AT,
        } as never);
        const controller = createController(mocks);

        const result = await controller.getCallingStatistic(callingDto());

        expect(result).toEqual({
            status: 'ready',
            data: [{ id: 1 }],
            requestKey: '2026-07-01|2026-07-30|1_2',
            generatedAt: GENERATED_AT,
            closedPeriod: true,
        });
        expect(mocks.queue.dispatch).not.toHaveBeenCalled();
        expect(mocks.pbx.init).not.toHaveBeenCalled();
    });

    it('кэш-хит открытого периода (задевает текущий месяц) → closedPeriod false', async () => {
        const mocks = createMocks();
        mocks.resultCache.getEnvelope.mockResolvedValueOnce({
            status: 'ready',
            data: [],
            generatedAt: GENERATED_AT,
        } as never);
        const controller = createController(mocks);

        const result = asEnvelope(
            await controller.getCallingStatistic(
                callingDto({
                    filters: {
                        departament: [{ ID: '1', NAME: 'И', LAST_NAME: 'И' }],
                        dateFrom: '2026-11-01',
                        dateTo: '2026-11-25',
                    } as never,
                }),
            ),
        );

        expect(result.status).toBe('ready');
        expect(result.closedPeriod).toBe(false);
        expect(result.generatedAt).toBe(GENERATED_AT);
    });

    it('error-конверт → status error с message, без авто-редиспатча', async () => {
        const mocks = createMocks();
        mocks.resultCache.getEnvelope.mockResolvedValueOnce({
            status: 'error',
            message: 'Битрикс не вернул команды',
            generatedAt: 'x',
        } as never);
        const controller = createController(mocks);

        const result = asEnvelope(
            await controller.getCallingStatistic(callingDto()),
        );

        expect(result.status).toBe('error');
        expect(result.message).toBe('Битрикс не вернул команды');
        expect(mocks.queue.dispatch).not.toHaveBeenCalled();
    });

    it('промах → dispatch c jobId-дедупом, нормализованными датами и опциями ретраев', async () => {
        const mocks = createMocks();
        const controller = createController(mocks);

        const result = asEnvelope(
            await controller.getCallingStatistic(callingDto()),
        );

        expect(result.status).toBe('queued');
        expect(mocks.queue.dispatch).toHaveBeenCalledWith(
            QueueNames.SALES_KPI_REPORT,
            JobNames.SALES_CALLING_STATISTIC,
            expect.objectContaining({
                domain: DOMAIN,
                requestKey: '2026-07-01|2026-07-30|1_2',
                resultKey: 'v1:result:2026-07-01_2026-07-30:1_2',
                filters: expect.objectContaining({
                    dateFrom: '2026-07-01',
                    dateTo: '2026-07-30',
                }) as Record<string, unknown>,
            }) as Record<string, unknown>,
            'calling-stat:v1:example.bitrix24.ru:2026-07-01_2026-07-30:1_2',
            {
                attempts: 2,
                backoff: { type: 'fixed', delay: 30_000 },
                removeOnComplete: true,
                removeOnFail: true,
            },
        );
    });

    it('легаси-даты нормализуются в тот же jobId, что и канон', async () => {
        const mocks = createMocks();
        const controller = createController(mocks);

        await controller.getCallingStatistic(
            callingDto({
                filters: {
                    departament: [
                        { ID: '2', NAME: 'П', LAST_NAME: 'П' },
                        { ID: '1', NAME: 'И', LAST_NAME: 'И' },
                    ],
                    dateFrom: '01.07.2026',
                    dateTo: '31.07.2026',
                } as never,
            }),
        );

        expect(mocks.queue.dispatch).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.anything(),
            'calling-stat:v1:example.bitrix24.ru:2026-07-01_2026-07-30:1_2',
            expect.anything(),
        );
    });

    it('forceRefresh обходит чтение конверта и сразу диспатчит', async () => {
        const mocks = createMocks();
        const controller = createController(mocks);

        const result = asEnvelope(
            await controller.getCallingStatistic(
                callingDto({ forceRefresh: true }),
            ),
        );

        expect(mocks.resultCache.getEnvelope).not.toHaveBeenCalled();
        expect(mocks.queue.dispatch).toHaveBeenCalled();
        expect(result.status).toBe('queued');
    });

    it('forceRefresh удаляет прежний конверт до постановки задачи — поллинг не получит старый результат', async () => {
        const mocks = createMocks();
        const controller = createController(mocks);

        await controller.getCallingStatistic(
            callingDto({ forceRefresh: true }),
        );

        expect(mocks.resultCache.drop).toHaveBeenCalledWith(
            'calling-stat',
            DOMAIN,
            'v1:result:2026-07-01_2026-07-30:1_2',
        );
        expect(callOrder(mocks.resultCache.drop)).toBeLessThan(
            callOrder(mocks.queue.dispatch),
        );
    });

    it('без forceRefresh конверт не удаляется', async () => {
        const mocks = createMocks();
        const controller = createController(mocks);

        await controller.getCallingStatistic(callingDto());
        await controller.getReport(reportDto());

        expect(mocks.resultCache.drop).not.toHaveBeenCalled();
    });

    it('невалидные даты → 400 BadRequest с русским сообщением', async () => {
        const mocks = createMocks();
        const controller = createController(mocks);

        await expect(
            controller.getCallingStatistic(
                callingDto({
                    filters: {
                        departament: [{ ID: '1', NAME: 'И', LAST_NAME: 'И' }],
                        dateFrom: 'июль',
                        dateTo: '2026-07-30',
                    } as never,
                }),
            ),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(mocks.queue.dispatch).not.toHaveBeenCalled();
    });

    it('kpi-report/get: промах → queued + dispatch job SALES_KPI_REPORT_GENERATE', async () => {
        const mocks = createMocks();
        const controller = createController(mocks);

        const result = await controller.getReport(reportDto());

        expect(result).toEqual({
            status: 'queued',
            requestKey: '2026-07-01|2026-07-30|1',
        });
        expect(mocks.queue.dispatch).toHaveBeenCalledWith(
            QueueNames.SALES_KPI_REPORT,
            JobNames.SALES_KPI_REPORT_GENERATE,
            expect.objectContaining({
                resultKey: 'v3:result:2026-07-01_2026-07-30:1',
                dueEnabled: false,
            }) as Record<string, unknown>,
            'kpi-report:v3:example.bitrix24.ru:2026-07-01_2026-07-30:1',
            expect.objectContaining({ removeOnComplete: true }) as Record<
                string,
                unknown
            >,
        );
    });

    it('kpi-report/get: режим хранилища on → хвост ds в ключе и jobId, «Пересчитать» уходит в задачу', async () => {
        const mocks = createMocks();
        mocks.dayStore.isOn.mockResolvedValue(true);
        const controller = createController(mocks);

        await controller.getReport(reportDto({ forceRefresh: true }));

        expect(mocks.dayStore.isOn).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.queue.dispatch).toHaveBeenCalledWith(
            QueueNames.SALES_KPI_REPORT,
            JobNames.SALES_KPI_REPORT_GENERATE,
            expect.objectContaining({
                resultKey: 'v3:result:2026-07-01_2026-07-30:1:ds',
                forceRefresh: true,
                dayStore: true,
            }) as Record<string, unknown>,
            // Обычной задачи нет — «Пересчитать» тем же jobId (один расчёт).
            'kpi-report:v3:example.bitrix24.ru:2026-07-01_2026-07-30:1:ds',
            expect.anything(),
        );
    });

    it('calling-statistic: режим хранилища on → хвост ds в ключе и jobId', async () => {
        const mocks = createMocks();
        mocks.dayStore.isOn.mockResolvedValue(true);
        const controller = createController(mocks);

        await controller.getCallingStatistic(callingDto());

        const [, , data, jobId] = mocks.queue.dispatch.mock
            .calls[0] as unknown as [
            string,
            string,
            { resultKey: string; forceRefresh: boolean },
            string,
        ];
        expect(data.resultKey.endsWith(':ds')).toBe(true);
        expect(data.forceRefresh).toBe(false);
        expect(jobId.endsWith(':ds')).toBe(true);
    });

    it('kpi-report/get: «К исполнению» включены на портале → ключ и jobId с хвостом due2, флаг в задаче', async () => {
        const mocks = createMocks();
        mocks.viewSettings.read.mockResolvedValue({
            dueEnabled: true,
            decisionCallsEnabled: false,
        });
        const controller = createController(mocks);

        await controller.getReport(reportDto());

        expect(mocks.viewSettings.read).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.resultCache.getEnvelope).toHaveBeenCalledWith(
            'kpi-report',
            DOMAIN,
            'v3:result:2026-07-01_2026-07-30:1:due2',
        );
        expect(mocks.queue.dispatch).toHaveBeenCalledWith(
            QueueNames.SALES_KPI_REPORT,
            JobNames.SALES_KPI_REPORT_GENERATE,
            expect.objectContaining({
                resultKey: 'v3:result:2026-07-01_2026-07-30:1:due2',
                dueEnabled: true,
            }) as Record<string, unknown>,
            'kpi-report:v3:example.bitrix24.ru:2026-07-01_2026-07-30:1:due2',
            expect.anything(),
        );
    });

    it('kpi-report/get: звонки по решению отдельно → хвост dc в ключе и jobId, флаг в задаче', async () => {
        const mocks = createMocks();
        mocks.viewSettings.read.mockResolvedValue({
            dueEnabled: false,
            decisionCallsEnabled: true,
        });
        const controller = createController(mocks);

        await controller.getReport(reportDto());

        expect(mocks.queue.dispatch).toHaveBeenCalledWith(
            QueueNames.SALES_KPI_REPORT,
            JobNames.SALES_KPI_REPORT_GENERATE,
            expect.objectContaining({
                resultKey: 'v3:result:2026-07-01_2026-07-30:1:dc',
                dueEnabled: false,
                decisionCallsEnabled: true,
            }) as Record<string, unknown>,
            'kpi-report:v3:example.bitrix24.ru:2026-07-01_2026-07-30:1:dc',
            expect.anything(),
        );
    });

    it('kpi-report/get: кэш-хит ready отдаёт данные, дату расчёта и closedPeriod без dispatch', async () => {
        const mocks = createMocks();
        mocks.resultCache.getEnvelope.mockResolvedValueOnce({
            status: 'ready',
            data: [{ id: 1 }],
            generatedAt: GENERATED_AT,
        } as never);
        const controller = createController(mocks);

        const result = await controller.getReport(reportDto());

        expect(result).toEqual({
            status: 'ready',
            data: [{ id: 1 }],
            requestKey: '2026-07-01|2026-07-30|1',
            generatedAt: GENERATED_AT,
            closedPeriod: true,
        });
        expect(mocks.queue.dispatch).not.toHaveBeenCalled();
    });

    it('kpi-report/get: кэш-хит периода, кончающегося первым днём текущего месяца → closedPeriod false', async () => {
        const mocks = createMocks();
        mocks.resultCache.getEnvelope.mockResolvedValueOnce({
            status: 'ready',
            data: [],
            generatedAt: GENERATED_AT,
        } as never);
        const controller = createController(mocks);

        const result = await controller.getReport(
            reportDto({
                filters: {
                    ...reportDto().filters,
                    dateFrom: '2026-10-15',
                    dateTo: '2026-11-01',
                },
            }),
        );

        expect(result).toMatchObject({
            status: 'ready',
            closedPeriod: false,
            generatedAt: GENERATED_AT,
        });
    });

    it('kpi-report/get: кэш-хит периода, кончающегося последним днём прошлого месяца → closedPeriod true', async () => {
        const mocks = createMocks();
        mocks.resultCache.getEnvelope.mockResolvedValueOnce({
            status: 'ready',
            data: [],
            generatedAt: GENERATED_AT,
        } as never);
        const controller = createController(mocks);

        const result = await controller.getReport(
            reportDto({
                filters: {
                    ...reportDto().filters,
                    dateFrom: '2026-10-01',
                    dateTo: '2026-10-31',
                },
            }),
        );

        expect(result).toMatchObject({ status: 'ready', closedPeriod: true });
    });

    it('kpi-report/get: error-конверт → status error с message, без авто-редиспатча', async () => {
        const mocks = createMocks();
        mocks.resultCache.getEnvelope.mockResolvedValueOnce({
            status: 'error',
            message: 'Битрикс не вернул команды',
            generatedAt: GENERATED_AT,
        } as never);
        const controller = createController(mocks);

        const result = await controller.getReport(reportDto());

        expect(result).toEqual({
            status: 'error',
            message: 'Битрикс не вернул команды',
            requestKey: '2026-07-01|2026-07-30|1',
        });
        expect(mocks.queue.dispatch).not.toHaveBeenCalled();
    });

    it('kpi-report/get: forceRefresh не читает кэш даже для закрытого периода и ставит задачу', async () => {
        const mocks = createMocks();
        const controller = createController(mocks);

        const result = await controller.getReport(
            reportDto({ forceRefresh: true }),
        );

        expect(mocks.resultCache.getEnvelope).not.toHaveBeenCalled();
        expect(mocks.resultCache.drop).toHaveBeenCalledWith(
            'kpi-report',
            DOMAIN,
            'v3:result:2026-07-01_2026-07-30:1',
        );
        expect(callOrder(mocks.resultCache.drop)).toBeLessThan(
            callOrder(mocks.queue.dispatch),
        );
        expect(mocks.queue.dispatch).toHaveBeenCalledWith(
            QueueNames.SALES_KPI_REPORT,
            JobNames.SALES_KPI_REPORT_GENERATE,
            expect.objectContaining({
                resultKey: 'v3:result:2026-07-01_2026-07-30:1',
            }) as Record<string, unknown>,
            // Обычной задачи нет — «Пересчитать» тем же jobId (один расчёт).
            'kpi-report:v3:example.bitrix24.ru:2026-07-01_2026-07-30:1',
            expect.anything(),
        );
        expect(result).toEqual({
            status: 'queued',
            requestKey: '2026-07-01|2026-07-30|1',
        });
    });

    it('режим off: «Пересчитать» при любой задаче в очереди — как на проде: тот же jobId, без удаления и отметок', async () => {
        const mocks = createMocks();
        const active = {
            data: {},
            getState: jest.fn(() => Promise.resolve('active')),
            remove: jest.fn(() => Promise.resolve(undefined)),
        };
        mocks.queue.getJob.mockResolvedValue(active as never);
        const controller = createController(mocks);

        await controller.getReport(reportDto({ forceRefresh: true }));
        await controller.getReport(reportDto());

        const jobIds = (mocks.queue.dispatch.mock.calls as unknown[][]).map(
            call => call[3],
        );
        expect(jobIds).toEqual([
            'kpi-report:v3:example.bitrix24.ru:2026-07-01_2026-07-30:1',
            'kpi-report:v3:example.bitrix24.ru:2026-07-01_2026-07-30:1',
        ]);
        expect(mocks.queue.getJob).not.toHaveBeenCalled();
        expect(active.remove).not.toHaveBeenCalled();
        expect(mocks.recounts.isMarked).not.toHaveBeenCalled();
        expect(mocks.recounts.begin).not.toHaveBeenCalled();
    });

    it('режим on: «Пересчитать» при ждущей обычной — она удаляется, один расчёт на нажатие', async () => {
        const mocks = createMocks();
        mocks.dayStore.isOn.mockResolvedValue(true);
        const waiting = {
            data: {},
            getState: jest.fn(() => Promise.resolve('waiting')),
            remove: jest.fn(() => Promise.resolve(undefined)),
        };
        // Основной jobId — ждущая обычная; задачи пересчёта :force нет.
        mocks.queue.getJob.mockImplementation(((_queue: string, id: string) =>
            Promise.resolve(id.endsWith(':force') ? null : waiting)) as never);
        const controller = createController(mocks);

        await controller.getReport(reportDto({ forceRefresh: true }));

        expect(waiting.remove).toHaveBeenCalledTimes(1);
        const jobIds = (mocks.queue.dispatch.mock.calls as unknown[][]).map(
            call => call[3],
        );
        expect(jobIds).toEqual([
            'kpi-report:v3:example.bitrix24.ru:2026-07-01_2026-07-30:1:ds',
        ]);
        expect(mocks.recounts.begin).not.toHaveBeenCalled();
    });

    it('режим on: «Пересчитать» при выполняющейся обычной — своя задача и отметка; опрос новую обычную не ставит', async () => {
        const mocks = createMocks();
        mocks.dayStore.isOn.mockResolvedValue(true);
        const job = (state: string) => ({
            data: {},
            getState: jest.fn(() => Promise.resolve(state)),
            remove: jest.fn(),
        });
        // Основной jobId — выполняющаяся обычная; задача :force появляется
        // в очереди, когда её поставили.
        mocks.queue.getJob.mockImplementation(((_queue: string, id: string) =>
            Promise.resolve(
                id.endsWith(':force')
                    ? (mocks.queue.dispatch.mock.calls as unknown[][]).some(
                          call => call[3] === id,
                      )
                        ? job('waiting')
                        : null
                    : job('active'),
            )) as never);
        const controller = createController(mocks);

        await controller.getReport(reportDto({ forceRefresh: true }));
        mocks.recounts.isMarked.mockResolvedValue(true);
        const polled = asEnvelope(await controller.getReport(reportDto()));

        expect(polled.status).toBe('queued');
        const forceId =
            'kpi-report:v3:example.bitrix24.ru:2026-07-01_2026-07-30:1:ds:force';
        expect(mocks.recounts.begin).toHaveBeenCalledWith(
            {
                app: 'kpi-report',
                domain: DOMAIN,
                resultKey: 'v3:result:2026-07-01_2026-07-30:1:ds',
            },
            forceId,
            expect.any(Date),
        );
        const jobIds = (mocks.queue.dispatch.mock.calls as unknown[][]).map(
            call => call[3],
        );
        expect(jobIds).toEqual([forceId]);
    });

    it('kpi-report/get: планы по дням выключены — ни поля plans, ни флага в задаче, сервис планов не вызывается', async () => {
        const mocks = createMocks();
        mocks.resultCache.getEnvelope.mockResolvedValueOnce({
            status: 'ready',
            data: [],
            generatedAt: GENERATED_AT,
        } as never);
        const controller = createController(mocks);

        const ready = asEnvelope(await controller.getReport(reportDto()));
        await controller.getReport(reportDto());

        expect(ready).not.toHaveProperty('plans');
        expect(mocks.plans.attach).not.toHaveBeenCalled();
        const [, , data] = mocks.queue.dispatch.mock.calls[0] as unknown as [
            string,
            string,
            Record<string, unknown>,
        ];
        expect(data).not.toHaveProperty('plansByDay');
        // Настройки читаются одним вызовом, как и раньше.
        expect(mocks.viewSettings.readForReport).toHaveBeenCalledTimes(2);
    });

    it('kpi-report/get: планы по дням включены — готовый ответ с plans, задача с флагом; ключи те же', async () => {
        const mocks = createMocks();
        mocks.plansByDay.value = true;
        mocks.resultCache.getEnvelope.mockResolvedValueOnce({
            status: 'ready',
            data: [],
            generatedAt: GENERATED_AT,
        } as never);
        const controller = createController(mocks);

        const ready = asEnvelope(await controller.getReport(reportDto()));
        await controller.getReport(reportDto());

        expect(ready.plans).toEqual({
            from: '2026-07-01',
            to: '2026-07-30',
            users: [],
        });
        expect(mocks.plans.attach).toHaveBeenCalledWith(
            DOMAIN,
            ['1'],
            '2026-07-01',
            '2026-07-30',
        );
        const [, , data, jobId] = mocks.queue.dispatch.mock
            .calls[0] as unknown as [
            string,
            string,
            Record<string, unknown>,
            string,
        ];
        expect(data.plansByDay).toBe(true);
        expect(data.resultKey).toBe('v3:result:2026-07-01_2026-07-30:1');
        expect(jobId).toBe(
            'kpi-report:v3:example.bitrix24.ru:2026-07-01_2026-07-30:1',
        );
    });
});
