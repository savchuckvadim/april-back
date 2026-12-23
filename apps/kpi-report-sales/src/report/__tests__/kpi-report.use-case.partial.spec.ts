import { Logger } from '@nestjs/common';
import type { KpiEventFactRecord } from '@lib/kpi-day-store';
import {
    REPORT_TASK_STORE_MODE,
    type ReportTaskStoreMode,
} from '@lib/portal-lib/store/app-settings';
import { ETimeZone } from '@lib/shared/lib/date';
import type { DayStoreEventsQuery } from '../../day-store/report-source/day-store-report.source';
import type { StoredReportFacts } from '../../day-store/lib/stored-report.util';
import {
    factRow,
    taskStoreFixture,
} from '../../task-store/source/__tests__/task-store-source.fixture';
import { ReportResultCacheService } from '../cache/report-result-cache.service';
import type { ReportGetFiltersDto } from '../dto/kpi-report-request.dto';
import type { KpiReportPartialResult } from '../types/kpi-report-partial.type';
import {
    KpiReportExtrasLoader,
    type KpiTasksOverdueCounts,
} from '../use-cases/kpi-report-extras.loader';
import { ReportKpiUseCase } from '../use-cases/kpi-report.use-case';

/*
 * Отчёт из хранилища по частям (задача 7 плана первой загрузки, 1б и П4):
 * дочитка дольше ~3 с — сначала числа последней удачной дочитки (dataAsOf),
 * итог — после неё; «Просрочено (задачи)» из Битрикса не держит первые
 * цифры (pending), из базы задач (`on`) — сразу итог. Промежуточное —
 * только конвертом partial, итог ложится поверх; «Пересчитать» во время
 * досылки итогом обычной задачи не перетирается.
 */
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const NOW = new Date('2026-12-23T07:00:00Z');
const AS_OF = new Date('2026-12-23T06:31:00Z');
const TASKS = 'tasks_overdue';
const RESULT_KEY_PREFIX = 'v3:result:';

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

const record = (elementId: number): KpiEventFactRecord => ({
    elementId,
    eventAt: '2026-12-10 10:00:00',
    eventDay: '2026-12-10',
    planDay: null,
    responsibleId: 1,
    eventType: 'call',
    eventAction: 'done',
    clientType: null,
    tags: [],
    companyId: null,
    leadId: null,
    dealId: null,
});

/** Хранилище на момент последней удачной дочитки: 1 звонок. */
const STALE: StoredReportFacts = { events: [record(1)], planned: [] };
/** После дочитки: 3 звонка. */
const FRESH: StoredReportFacts = {
    events: [record(1), record(2), record(3)],
    planned: [],
};

const filters = (): ReportGetFiltersDto =>
    ({
        dateFrom: '2026-12-01',
        dateTo: '2026-12-23',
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
}

const deferred = <T>(): Deferred<T> => {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>(onResolve => {
        resolve = onResolve;
    });
    return { promise, resolve };
};

const flush = (): Promise<void> =>
    new Promise(resolve => setImmediate(resolve));

type FactsScript = (
    query: DayStoreEventsQuery,
) => Promise<StoredReportFacts | null>;

/** Ворота верят сразу: свежие записи. */
const fresh: FactsScript = () => Promise.resolve(FRESH);

/**
 * Ранний ответ ворот (как `DayStoreReportSource`): слушателю — записи на
 * момент последней удачной дочитки, итог — когда дочитка закончится.
 */
const early =
    (topUp: Promise<void>): FactsScript =>
    async query => {
        await query.onProvisional?.(STALE, AS_OF);
        await topUp;
        return FRESH;
    };

interface MemoryWrite {
    key: string;
    data: { status: string };
}

const setup = (
    options: {
        tasks?: boolean;
        mode?: ReportTaskStoreMode;
        taskStoreReady?: boolean;
        facts?: FactsScript;
        superseded?: { value: boolean };
    } = {},
) => {
    const api = {
        addCmdBatch: jest.fn(),
        callBatchWithConcurrency: jest.fn(),
    };
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                portal: { id: 1 },
                bitrix: { api },
                PortalModel: {
                    getHook: () => 'https://hook',
                    getListByCode: (code: string) =>
                        code === 'sales_kpi' ? kpiList : undefined,
                    getConfiguredSalesTaskGroupId: () => 89,
                    getTimezone: () => ETimeZone.EUROPE_MOSCOW,
                },
            }),
        ),
    };
    const entries = new Map<string, MemoryWrite['data']>();
    const appCache = {
        set: jest.fn((write: MemoryWrite) => {
            entries.set(write.key, write.data);
            return Promise.resolve();
        }),
        get: jest.fn((at: { key: string }) =>
            Promise.resolve(entries.get(at.key) ?? null),
        ),
    };
    const base = new ReportResultCacheService(appCache as never);
    const superseded = options.superseded;
    const cache = superseded
        ? base.guarded(() => Promise.resolve(superseded.value))
        : base;
    const store = {
        isOn: jest.fn(() => Promise.resolve(true)),
        eventFacts: jest.fn(options.facts ?? fresh),
        requestReread: jest.fn(() => Promise.resolve()),
    };
    const taskStore = taskStoreFixture({
        mode: options.mode ?? REPORT_TASK_STORE_MODE.off,
        rows: [factRow(1, { responsibleId: 1 })],
        ...(options.taskStoreReady === false ? { sync: null } : {}),
    });
    const tasks = jest.spyOn(KpiReportExtrasLoader.prototype, 'tasksOverdue');
    const onPartial = jest.fn<Promise<void>, [KpiReportPartialResult]>(() =>
        Promise.resolve(),
    );
    const useCase = new ReportKpiUseCase();
    const ready = useCase.init(
        DOMAIN,
        pbx as never,
        cache,
        { tasksOverdueEnabled: options.tasks === true },
        store,
        taskStore.source,
    );
    /** Статусы конвертов результата отчёта по порядку записи. */
    const writes = (): string[] =>
        appCache.set.mock.calls.flatMap(([write]) =>
            write.key.startsWith(RESULT_KEY_PREFIX) ? [write.data.status] : [],
        );
    const generate = (progressive = true) =>
        useCase.generateKpiReport(filters(), NOW, {
            dayStore: true,
            topUpWait: 'long',
            ...(progressive ? { onPartial } : {}),
        });
    return { api, store, tasks, onPartial, ready, writes, generate };
};

const countsOf = (report: { kpi: { id: string; count: number }[] }[]) =>
    new Map(report[0].kpi.map(kpi => [kpi.id, kpi.count]));

/** n-й промежуточный ответ слушателю. */
const partialAt = (
    onPartial: jest.Mock<Promise<void>, [KpiReportPartialResult]>,
    index: number,
): KpiReportPartialResult => onPartial.mock.calls[index][0];

describe('ReportKpiUseCase: отчёт из хранилища по частям', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('1б: дочитка дольше ~3 с — partial с числами последней удачной и dataAsOf её времени; после дочитки — итог из базы', async () => {
        const topUp = deferred<void>();
        const { store, onPartial, ready, writes, generate, api } = setup({
            facts: early(topUp.promise),
        });
        await ready;

        const pending = generate();
        await flush();

        const [query] = store.eventFacts.mock.calls[0];
        expect(query.topUpWait).toBe('long');
        expect(typeof query.onProvisional).toBe('function');
        expect(onPartial).toHaveBeenCalledTimes(1);
        const first = partialAt(onPartial, 0);
        expect(first.dataAsOf).toBe(AS_OF.toISOString());
        expect(first.pending).toEqual([]);
        expect(countsOf(first.report).get('call_done')).toBe(1);
        // П19: предварительное — конвертом partial, не итогом.
        expect(writes()).toEqual(['partial']);

        topUp.resolve();
        const report = await pending;

        expect(countsOf(report).get('call_done')).toBe(3);
        expect(writes()).toEqual(['partial', 'ready']);
        expect(onPartial).toHaveBeenCalledTimes(1);
        expect(api.callBatchWithConcurrency).not.toHaveBeenCalled();
    });

    it.each([
        ['хранилище задач off', REPORT_TASK_STORE_MODE.off, true],
        ['хранилище задач shadow', REPORT_TASK_STORE_MODE.shadow, true],
        ['on, но база задач не готова', REPORT_TASK_STORE_MODE.on, false],
    ])(
        '%s — «Просрочено (задачи)» из Битрикса: первое partial без неё (pending), итог — с ней',
        async (_name, mode, taskStoreReady) => {
            const read = deferred<KpiTasksOverdueCounts>();
            const { tasks, onPartial, ready, writes, generate } = setup({
                tasks: true,
                mode,
                taskStoreReady,
            });
            tasks.mockImplementation(() => read.promise);
            await ready;

            const pending = generate();
            await flush();

            expect(onPartial).toHaveBeenCalledTimes(1);
            const first = partialAt(onPartial, 0);
            expect(first).toMatchObject({ dataAsOf: null, pending: [TASKS] });
            expect(countsOf(first.report).get('call_done')).toBe(3);
            // Ячейка pending-колонки — заглушка: фронт показывает «…».
            expect(countsOf(first.report).get(TASKS)).toBe(0);
            expect(writes()).toEqual(['partial']);

            read.resolve(new Map([['1', 4]]));
            const report = await pending;

            expect(countsOf(report).get(TASKS)).toBe(4);
            expect(writes()).toEqual(['partial', 'ready']);
        },
    );

    it('хранилище задач on, база готова — сразу итог: колонка из базы, промежуточного нет, Битрикс не читается', async () => {
        const { tasks, onPartial, ready, writes, generate } = setup({
            tasks: true,
            mode: REPORT_TASK_STORE_MODE.on,
        });
        await ready;

        const report = await generate();

        expect(onPartial).not.toHaveBeenCalled();
        expect(tasks).not.toHaveBeenCalled();
        expect(countsOf(report).get(TASKS)).toBe(1);
        expect(writes()).toEqual(['ready']);
    });

    it('колонка задач уже прочитана к моменту строк — без промежуточного', async () => {
        const { tasks, onPartial, ready, generate } = setup({
            tasks: true,
            facts: async () => {
                await flush();
                return FRESH;
            },
        });
        tasks.mockResolvedValue(new Map([['1', 4]]));
        await ready;

        const report = await generate();

        expect(onPartial).not.toHaveBeenCalled();
        expect(countsOf(report).get(TASKS)).toBe(4);
    });

    it('1б и задачи из Битрикса: хранилище на ЧЧ:ММ без колонки → свежие без колонки → итог с ней', async () => {
        const topUp = deferred<void>();
        const read = deferred<KpiTasksOverdueCounts>();
        const { tasks, onPartial, ready, writes, generate } = setup({
            tasks: true,
            facts: early(topUp.promise),
        });
        tasks.mockImplementation(() => read.promise);
        await ready;

        const pending = generate();
        await flush();
        expect(partialAt(onPartial, 0)).toMatchObject({
            dataAsOf: AS_OF.toISOString(),
            pending: [TASKS],
        });
        expect(countsOf(partialAt(onPartial, 0).report).get('call_done')).toBe(
            1,
        );

        topUp.resolve();
        await flush();
        expect(onPartial).toHaveBeenCalledTimes(2);
        expect(partialAt(onPartial, 1)).toMatchObject({
            dataAsOf: null,
            pending: [TASKS],
        });
        expect(countsOf(partialAt(onPartial, 1).report).get('call_done')).toBe(
            3,
        );

        read.resolve(new Map([['1', 4]]));
        const report = await pending;
        expect(countsOf(report).get(TASKS)).toBe(4);
        expect(writes()).toEqual(['partial', 'partial', 'ready']);
    });

    it('без progressive (старый фронт) — ворота без раннего ответа, ни слушателя, ни конверта partial', async () => {
        const topUp = deferred<void>();
        const read = deferred<KpiTasksOverdueCounts>();
        const { store, tasks, ready, writes, generate } = setup({
            tasks: true,
            facts: early(topUp.promise),
        });
        tasks.mockImplementation(() => read.promise);
        await ready;

        const pending = generate(false);
        await flush();
        const [query] = store.eventFacts.mock.calls[0];
        expect(query.onProvisional).toBeUndefined();
        expect(writes()).toEqual([]);

        topUp.resolve();
        read.resolve(new Map([['1', 4]]));
        await pending;
        expect(writes()).toEqual(['ready']);
    });

    it('«Пересчитать» во время досылки: промежуточный записан, итог обычной задачи поверх пересчёта не пишется', async () => {
        const topUp = deferred<void>();
        const superseded = { value: false };
        const { onPartial, ready, writes, generate } = setup({
            facts: early(topUp.promise),
            superseded,
        });
        await ready;

        const pending = generate();
        await flush();
        expect(onPartial).toHaveBeenCalledTimes(1);
        expect(writes()).toEqual(['partial']);

        // Человек нажал «Пересчитать», пока шла дочитка.
        superseded.value = true;
        topUp.resolve();
        await pending;

        expect(writes()).toEqual(['partial']);
    });
});
