import { Logger } from '@nestjs/common';
import {
    CALL_CLASS,
    getCallContext,
    runAsAwaitedCallSource,
    runAsCallSource,
    type CallContext,
} from '@lib/core/call-context';
import type { KpiEventFactRecord } from '@lib/kpi-day-store';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { StoredReportFacts } from '../../day-store/lib/stored-report.util';
import {
    KPI_REPORT_BITRIX_TIMEOUT_MS,
    KPI_REPORT_TASKS_CALL_SOURCE,
} from '../constants/report-queue.const';
import type { ReportGetFiltersDto } from '../dto/kpi-report-request.dto';
import {
    KpiReportExtrasLoader,
    type KpiTasksOverdueCounts,
} from '../use-cases/kpi-report-extras.loader';
import { ReportKpiUseCase } from '../use-cases/kpi-report.use-case';

/**
 * 16.12 (garantservisvoronezh, «Просрочено (задачи)» включено): на пути
 * хранилища задачи читались ПОСЛЕ ворот и строк, раундами по ~20 с. Теперь
 * чтение идёт параллельно, а путь Битрикса берёт уже идущее чтение.
 */
const DOMAIN = 'example.bitrix24.ru';
const TASKS = 'tasks_overdue';

const kpiList = {
    bitrixId: '55',
    bitrixfields: [
        {
            code: 'sales_kpi_event_action',
            bitrixCamelId: 'PROPERTY_100',
            items: [
                { code: 'plan', name: 'План', bitrixId: 11 },
                { code: 'done', name: 'Факт', bitrixId: 12 },
            ],
        },
        {
            code: 'sales_kpi_event_type',
            bitrixCamelId: 'PROPERTY_101',
            items: [{ code: 'call', name: 'Звонок', bitrixId: 21 }],
        },
        { code: 'sales_kpi_responsible', bitrixCamelId: 'PROPERTY_102' },
        { code: 'sales_kpi_event_date', bitrixCamelId: 'PROPERTY_103' },
    ],
};

const TOTALS = { user_1_action_call_plan: 9, user_1_action_call_done: 9 };

const batchChunk = (): IBitrixBatchResponseResult =>
    ({
        result: Object.fromEntries(Object.keys(TOTALS).map(key => [key, []])),
        result_total: TOTALS,
        result_error: [],
        result_next: [],
    }) as unknown as IBitrixBatchResponseResult;

const record = (eventAction: string): KpiEventFactRecord => ({
    elementId: Math.floor(Math.random() * 1e6),
    eventAt: '2026-06-10 10:00:00',
    eventDay: '2026-06-10',
    planDay: null,
    responsibleId: 1,
    eventType: 'call',
    eventAction,
    clientType: null,
    tags: [],
    companyId: null,
    leadId: null,
    dealId: null,
});

const FACTS: StoredReportFacts = {
    events: [record('done'), record('done')],
    planned: [],
};

const filters = (): ReportGetFiltersDto =>
    ({
        dateFrom: '2026-06-01',
        dateTo: '2026-06-30',
        userIds: ['1'],
        departament: [{ ID: '1', NAME: 'Иван', LAST_NAME: 'Иванов' }],
        userFieldId: '',
        dateFieldId: '',
        actionFieldId: '',
        currentActions: {},
    }) as ReportGetFiltersDto;

interface Deferred<T> {
    promise: Promise<T>;
    resolve(value: T): void;
    reject(error: Error): void;
}

const deferred = <T>(): Deferred<T> => {
    let resolve: (value: T) => void = () => undefined;
    let reject: (error: Error) => void = () => undefined;
    const promise = new Promise<T>((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
    });
    return { promise, resolve, reject };
};

const overdueOf = (count: number): KpiTasksOverdueCounts =>
    new Map([['1', count]]);

const flush = (): Promise<void> =>
    new Promise(resolve => setImmediate(resolve));

const setup = (tasksOverdueEnabled = true, on = true) => {
    /** Класс вызова основного батча пути Битрикса. */
    const batchClasses: string[] = [];
    const api = {
        addCmdBatch: jest.fn(),
        callBatchWithConcurrency: jest.fn(() => {
            batchClasses.push(getCallContext().callClass);
            return Promise.resolve([batchChunk()]);
        }),
    };
    /** Номер экземпляра Битрикса: 1 — основной (init отчёта), дальше — свои. */
    let instances = 0;
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                portal: { id: 1 },
                bitrix: { api, instance: ++instances },
                PortalModel: {
                    getHook: () => 'https://hook',
                    getListByCode: (code: string) =>
                        code === 'sales_kpi' ? kpiList : undefined,
                },
            }),
        ),
    };
    const facts = deferred<StoredReportFacts | null>();
    const store = {
        isOn: jest.fn(() => Promise.resolve(on)),
        eventFacts: jest.fn(() => facts.promise),
        requestReread: jest.fn(() => Promise.resolve()),
    };
    const tasks = jest.spyOn(KpiReportExtrasLoader.prototype, 'tasksOverdue');
    const useCase = new ReportKpiUseCase();
    const ready = useCase.init(
        DOMAIN,
        pbx as never,
        undefined,
        { tasksOverdueEnabled },
        store,
    );
    return { api, pbx, store, facts, tasks, useCase, ready, batchClasses };
};

/** Номер экземпляра Битрикса, на котором шло n-е чтение задач. */
const instanceOf = (tasks: jest.SpyInstance, call: number): unknown => {
    const loader: unknown = tasks.mock.contexts[call];
    const bitrix: unknown =
        typeof loader === 'object' && loader !== null
            ? Reflect.get(loader, 'bitrix')
            : undefined;
    return typeof bitrix === 'object' && bitrix !== null
        ? Reflect.get(bitrix, 'instance')
        : undefined;
};

const countsOf = (report: { kpi: { id: string; count: number }[] }[]) =>
    new Map(report[0].kpi.map(kpi => [kpi.id, kpi.count]));

describe('ReportKpiUseCase: «Просрочено (задачи)» на пути хранилища', () => {
    afterEach(() => jest.restoreAllMocks());

    it('задачи читаются параллельно с воротами, а не после них; отчёт из хранилища', async () => {
        const { api, facts, tasks, useCase, ready } = setup();
        const read = deferred<KpiTasksOverdueCounts>();
        tasks.mockImplementation(() => read.promise);
        await ready;

        const pending = useCase.generateKpiReport(filters());
        await flush();
        // Ворота ещё не ответили, а чтение задач уже идёт.
        expect(tasks).toHaveBeenCalledTimes(1);
        facts.resolve(FACTS);
        read.resolve(overdueOf(3));
        const report = await pending;

        const counts = countsOf(report);
        expect(counts.get('call_done')).toBe(2);
        expect(counts.get(TASKS)).toBe(3);
        expect(api.callBatchWithConcurrency).not.toHaveBeenCalled();
        expect(useCase.computedFromStore()).toBe(true);
    });

    it('хранилищу нельзя верить — путь Битрикса берёт уже идущее чтение задач, второй раз не читает', async () => {
        const { api, facts, tasks, useCase, ready } = setup();
        const read = deferred<KpiTasksOverdueCounts>();
        tasks.mockImplementation(() => read.promise);
        await ready;

        const pending = useCase.generateKpiReport(filters());
        await flush();
        facts.resolve(null);
        await flush();
        // Путь Битрикса пошёл, не дожидаясь задач.
        expect(api.callBatchWithConcurrency).toHaveBeenCalled();
        read.resolve(overdueOf(4));
        const report = await pending;

        expect(tasks).toHaveBeenCalledTimes(1);
        expect(countsOf(report).get('call_done')).toBe(9);
        expect(countsOf(report).get(TASKS)).toBe(4);
        expect(useCase.computedFromStore()).toBe(false);
    });

    it('сбой чтения задач на пути хранилища — как раньше: путь Битрикса и задачи заново', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { api, facts, tasks, useCase, ready } = setup();
        tasks
            .mockRejectedValueOnce(new Error('tasks.task.list: таймаут'))
            .mockResolvedValueOnce(overdueOf(5));
        await ready;
        facts.resolve(FACTS);

        const report = await useCase.generateKpiReport(filters());

        expect(tasks).toHaveBeenCalledTimes(2);
        expect(api.callBatchWithConcurrency).toHaveBeenCalled();
        expect(countsOf(report).get(TASKS)).toBe(5);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('tasks.task.list: таймаут'),
        );
    });

    it('путь хранилища: задачи — своим экземпляром и интерактивом с таймаутом отчёта; колонки нет — лишнего init нет', async () => {
        const withTasks = setup();
        const seen: CallContext[] = [];
        withTasks.tasks.mockImplementation(() => {
            seen.push({ ...getCallContext() });
            return Promise.resolve(overdueOf(1));
        });
        await withTasks.ready;
        withTasks.facts.resolve(FACTS);
        // Отчёт ждёт человек: очередь его отчёта (как SalesKpiReportQueueProcessor).
        const after = await runAsAwaitedCallSource(
            'queue:kpi-report',
            'Отчёт KPI',
            async () => {
                await withTasks.useCase.generateKpiReport(filters());
                return { ...getCallContext() };
            },
        );
        expect(withTasks.pbx.init).toHaveBeenCalledTimes(2);
        expect(instanceOf(withTasks.tasks, 0)).toBe(2);
        expect(seen).toEqual([
            {
                callClass: CALL_CLASS.interactive,
                source: KPI_REPORT_TASKS_CALL_SOURCE,
                requestTimeoutMs: KPI_REPORT_BITRIX_TIMEOUT_MS,
            },
        ]);
        // Сам отчёт после чтения задач — фон, как был.
        expect(after.callClass).toBe(CALL_CLASS.background);
        jest.restoreAllMocks();

        const without = setup(false);
        await without.ready;
        without.facts.resolve(FACTS);
        await without.useCase.generateKpiReport(filters());
        expect(without.pbx.init).toHaveBeenCalledTimes(1);
    });

    it('снимок публичной ссылки (фон, никто не ждёт) — задачи в его фоновом контексте, мимо места фона не идут', async () => {
        const { facts, tasks, useCase, ready } = setup();
        const seen: CallContext[] = [];
        tasks.mockImplementation(() => {
            seen.push({ ...getCallContext() });
            return Promise.resolve(overdueOf(3));
        });
        await ready;
        facts.resolve(FACTS);

        const report = await runAsCallSource(
            'queue:kpi-share-link-refresh',
            'Обновление публичной ссылки',
            () => useCase.generateKpiReport(filters()),
        );

        expect(seen).toEqual([
            {
                callClass: CALL_CLASS.background,
                source: 'queue:kpi-share-link-refresh',
                operation: 'Обновление публичной ссылки',
            },
        ]);
        expect(countsOf(report).get(TASKS)).toBe(3);
    });

    it('хранилищу нельзя верить — путь Битрикса фоном, даже пока идёт интерактивное чтение задач', async () => {
        const { facts, tasks, useCase, ready, batchClasses } = setup();
        tasks.mockResolvedValue(overdueOf(2));
        await ready;
        facts.resolve(null);

        await useCase.generateKpiReport(filters());

        expect(batchClasses).toEqual([CALL_CLASS.background]);
    });

    it('портал off — как на проде: один pbx.init, задачи на основном экземпляре после батча, фоном', async () => {
        const { api, pbx, tasks, useCase, ready } = setup(true, false);
        const seen: CallContext[] = [];
        tasks.mockImplementation(() => {
            seen.push({ ...getCallContext() });
            return Promise.resolve(overdueOf(6));
        });
        await ready;

        const report = await useCase.generateKpiReport(filters());

        expect(pbx.init).toHaveBeenCalledTimes(1);
        expect(tasks).toHaveBeenCalledTimes(1);
        expect(instanceOf(tasks, 0)).toBe(1);
        expect(
            api.callBatchWithConcurrency.mock.invocationCallOrder[0],
        ).toBeLessThan(tasks.mock.invocationCallOrder[0]);
        expect(seen.map(context => context.callClass)).toEqual([
            CALL_CLASS.background,
        ]);
        expect(countsOf(report).get(TASKS)).toBe(6);
    });

    it('сбой задач на пути хранилища — повтор на пути Битрикса на основном экземпляре', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { facts, tasks, useCase, ready } = setup();
        tasks
            .mockRejectedValueOnce(new Error('обрыв'))
            .mockResolvedValueOnce(overdueOf(5));
        await ready;
        facts.resolve(FACTS);

        await useCase.generateKpiReport(filters());

        expect(instanceOf(tasks, 0)).toBe(2);
        expect(instanceOf(tasks, 1)).toBe(1);
        warn.mockRestore();
    });
});
