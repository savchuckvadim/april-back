import { Logger } from '@nestjs/common';
import type { KpiEventFactRecord } from '@lib/kpi-day-store';
import { ETimeZone } from '@lib/shared/lib/date';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { StoredReportFacts } from '../../day-store/lib/stored-report.util';
import { normalizeReportPeriod } from '../../shared/lib/date-util';
import { KpiTasksOverdueCache } from '../cache/kpi-tasks-overdue.cache';
import type { ReportGetFiltersDto } from '../dto/kpi-report-request.dto';
import { REPORT_TASKS_OVERDUE_COLUMN } from '../lib/report-extra-columns.util';
import {
    KpiReportExtrasLoader,
    type KpiTasksOverdueCounts,
} from '../use-cases/kpi-report-extras.loader';
import { ReportKpiUseCase } from '../use-cases/kpi-report.use-case';
import { KpiTasksReader } from '../use-cases/kpi-tasks.reader';

/**
 * «Просрочено (задачи)» периода целиком в прошлых месяцах хранится своей
 * записью кэша до «Пересчитать» (долгий TTL, как закрытые месяцы); период
 * текущего месяца — без кэша, как раньше; чтение с обрезкой не кэшируется;
 * конверт отчёта из хранилища остаётся буфером (его TTL не продлевается).
 */

const DOMAIN = 'example.bitrix24.ru';
const NOW = new Date('2026-12-18T10:00:00+03:00');
const CLOSED_TTL = 180 * 24 * 3600;
const BUFFER_TTL = 180;
const OVERDUE_KEY = 'v3:tasks-overdue:2026-06-01_2026-06-30:1:g89';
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

/** Ответ основного батча пути Битрикса («Пересчитать»). */
const TOTALS = { user_1_action_call_plan: 1, user_1_action_call_done: 1 };

const record = (): KpiEventFactRecord => ({
    elementId: Math.floor(Math.random() * 1e6),
    eventAt: '2026-06-10 10:00:00',
    eventDay: '2026-06-10',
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

const FACTS: StoredReportFacts = { events: [record()], planned: [] };

const filters = (dateFrom: string, dateTo: string): ReportGetFiltersDto =>
    ({
        dateFrom,
        dateTo,
        userIds: ['1'],
        departament: [{ ID: '1', NAME: 'Иван', LAST_NAME: 'Иванов' }],
        userFieldId: '',
        dateFieldId: '',
        actionFieldId: '',
        currentActions: {},
    }) as ReportGetFiltersDto;

/** Кэш конвертов в памяти: ключ → данные и TTL записи. */
const memoryCache = () => {
    const entries = new Map<string, { data: unknown; ttl: number }>();
    return {
        entries,
        getEnvelope: jest.fn((_app: string, _domain: string, key: string) => {
            const entry = entries.get(key);
            return Promise.resolve(
                entry
                    ? { status: 'ready', data: entry.data, generatedAt: '' }
                    : null,
            );
        }),
        setReady: jest.fn(
            (
                _app: string,
                _domain: string,
                key: string,
                data: unknown,
                ttl: number,
            ) => {
                entries.set(key, { data, ttl });
                return Promise.resolve();
            },
        ),
    };
};

const setup = async () => {
    const api = {
        addCmdBatch: jest.fn(),
        callBatchWithConcurrency: jest.fn(() =>
            Promise.resolve([
                {
                    result: Object.fromEntries(
                        Object.keys(TOTALS).map(key => [key, []]),
                    ),
                    result_total: TOTALS,
                    result_error: [],
                    result_next: [],
                } as unknown as IBitrixBatchResponseResult,
            ]),
        ),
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
                },
            }),
        ),
    };
    const store = {
        isOn: jest.fn(() => Promise.resolve(true)),
        eventFacts: jest.fn(() => Promise.resolve(FACTS)),
        requestReread: jest.fn(() => Promise.resolve()),
    };
    const tasks = jest
        .spyOn(KpiReportExtrasLoader.prototype, 'tasksOverdue')
        .mockResolvedValue(new Map([['1', 3]]) as KpiTasksOverdueCounts);
    const cache = memoryCache();
    const useCase = new ReportKpiUseCase();
    await useCase.init(
        DOMAIN,
        pbx as never,
        cache as never,
        { tasksOverdueEnabled: true },
        store,
    );
    return { useCase, tasks, cache };
};

const overdueOf = (report: { kpi: { id: string; count: number }[] }[]) =>
    report[0].kpi.find(kpi => kpi.id === TASKS)?.count;

describe('ReportKpiUseCase: «Просрочено (задачи)» закрытого периода в кэше', () => {
    afterEach(() => jest.restoreAllMocks());

    it('закрытый период: число — своей записью на долгий TTL, повтор без Битрикса; конверт — буфер', async () => {
        const { useCase, tasks, cache } = await setup();

        const first = await useCase.generateKpiReport(
            filters('2026-06-01', '2026-06-30'),
            NOW,
        );
        expect(overdueOf(first)).toBe(3);
        expect(cache.entries.get(OVERDUE_KEY)).toEqual({
            data: { '1': 3 },
            ttl: CLOSED_TTL,
        });
        // Конверт отчёта из хранилища — прежний буфер, не продлён.
        const envelopes = [...cache.entries.entries()].filter(
            ([key]) => key !== OVERDUE_KEY,
        );
        expect(envelopes).toHaveLength(1);
        expect(envelopes[0][1].ttl).toBe(BUFFER_TTL);

        const second = await useCase.generateKpiReport(
            filters('2026-06-01', '2026-06-30'),
            NOW,
        );
        expect(overdueOf(second)).toBe(3);
        expect(tasks).toHaveBeenCalledTimes(1);
    });

    it('«Пересчитать» кэш не читает: число перечитывается и перезаписывается', async () => {
        const { useCase, tasks, cache } = await setup();
        cache.entries.set(OVERDUE_KEY, { data: { '1': 1 }, ttl: CLOSED_TTL });

        const report = await useCase.generateKpiReport(
            filters('2026-06-01', '2026-06-30'),
            NOW,
            { forceRefresh: true },
        );

        expect(tasks).toHaveBeenCalledTimes(1);
        expect(overdueOf(report)).toBe(3);
        expect(cache.entries.get(OVERDUE_KEY)).toEqual({
            data: { '1': 3 },
            ttl: CLOSED_TTL,
        });
    });

    it.each([
        ['с сегодняшним днём', '2026-12-18'],
        ['текущего месяца, кончившийся вчера', '2026-12-17'],
    ])(
        'период %s — без своего кэша, задачи читаются каждый раз',
        async (_title, to) => {
            const { useCase, tasks, cache } = await setup();

            await useCase.generateKpiReport(filters('2026-12-01', to), NOW);
            await useCase.generateKpiReport(filters('2026-12-01', to), NOW);

            expect(tasks).toHaveBeenCalledTimes(2);
            expect(
                [...cache.entries.keys()].some(key =>
                    key.includes('tasks-overdue'),
                ),
            ).toBe(false);
        },
    );
});

describe('KpiTasksOverdueCache', () => {
    const target = (patch: { groupId?: number; enabled?: boolean } = {}) => ({
        domain: DOMAIN,
        period: normalizeReportPeriod('2026-06-01', '2026-06-30'),
        departament: [{ ID: '1', NAME: '', LAST_NAME: '' }],
        now: NOW,
        force: false,
        enabled: patch.enabled ?? true,
        groupId: () => ('groupId' in patch ? patch.groupId : 89),
    });
    const read = (truncated = false) =>
        Promise.resolve({ counts: new Map([['1', 2]]), truncated });

    it('замораживается только период целиком в прошлых месяцах; кончившийся вчера в текущем месяце — нет', async () => {
        const cache = memoryCache();
        const lastMonth = new KpiTasksOverdueCache(cache as never, {
            ...target(),
            period: normalizeReportPeriod('2026-11-01', '2026-11-30'),
        });
        const yesterday = new KpiTasksOverdueCache(cache as never, {
            ...target(),
            period: normalizeReportPeriod('2026-12-17', '2026-12-17'),
        });
        const crossing = new KpiTasksOverdueCache(cache as never, {
            ...target(),
            period: normalizeReportPeriod('2026-11-20', '2026-12-05'),
        });

        await lastMonth.through(() => read());
        await yesterday.through(() => read());
        await crossing.through(() => read());

        expect([...cache.entries.keys()]).toEqual([
            'v3:tasks-overdue:2026-11-01_2026-11-30:1:g89',
        ]);
    });

    it('чтение с обрезкой (предохранитель страниц) в кэш не кладётся', async () => {
        const cache = memoryCache();

        const counts = await new KpiTasksOverdueCache(
            cache as never,
            target(),
        ).through(() => read(true));

        expect(counts).toEqual(new Map([['1', 2]]));
        expect(cache.entries.size).toBe(0);
    });

    it('группа обзвона не задана или колонки нет — не кэшируем', async () => {
        const cache = memoryCache();

        await new KpiTasksOverdueCache(
            cache as never,
            target({ groupId: undefined }),
        ).through(() => read());
        await new KpiTasksOverdueCache(
            cache as never,
            target({ enabled: false }),
        ).through(() => read());

        expect(cache.getEnvelope).not.toHaveBeenCalled();
        expect(cache.entries.size).toBe(0);
    });

    it('lookup: прочитано — cached null; повтор из кэша — запись с моментом (для сверки shadow)', async () => {
        const cache = memoryCache();
        const first = await new KpiTasksOverdueCache(
            cache as never,
            target(),
        ).lookup(() => read());
        expect(first).toEqual({
            counts: new Map([['1', 2]]),
            cached: null,
        });
        const second = await new KpiTasksOverdueCache(
            cache as never,
            target(),
        ).lookup(() => read());
        expect(second.counts).toEqual(new Map([['1', 2]]));
        expect(second.cached).not.toBeNull();
        expect(typeof second.cached?.generatedAt).toBe('string');
    });

    it('кэш недоступен — число читается, отчёт не падает', async () => {
        const cache = memoryCache();
        cache.getEnvelope.mockRejectedValueOnce(new Error('redis down'));
        cache.setReady.mockRejectedValueOnce(new Error('redis down'));

        await expect(
            new KpiTasksOverdueCache(cache as never, target()).through(() =>
                read(),
            ),
        ).resolves.toEqual(new Map([['1', 2]]));
    });
});

describe('KpiReportExtrasLoader.tasksOverdue: обрезка', () => {
    afterEach(() => jest.restoreAllMocks());

    it('сотрудник, упёршийся в предохранитель страниц, — ячейкой «занижено»', async () => {
        jest.spyOn(KpiTasksReader.prototype, 'loadReport').mockResolvedValue({
            rows: new Map([['1', []]]),
            truncatedUserIds: ['1'],
        });
        const cells = new Set<string>();

        await new KpiReportExtrasLoader(
            { batch: { task: { getList: jest.fn() } }, api: {} } as never,
            {
                domain: DOMAIN,
                timezone: () => ETimeZone.EUROPE_MOSCOW,
                taskGroupId: () => 89,
            },
            new Logger('test'),
        ).tasksOverdue(
            [{ ID: '1', NAME: '', LAST_NAME: '' }],
            normalizeReportPeriod('2026-11-01', '2026-11-30'),
            [
                {
                    kind: 'tasks',
                    innerCode: REPORT_TASKS_OVERDUE_COLUMN.innerCode,
                    name: REPORT_TASKS_OVERDUE_COLUMN.name,
                },
            ] as never,
            NOW,
            cells,
        );

        expect([...cells]).toEqual([
            `1:${REPORT_TASKS_OVERDUE_COLUMN.innerCode}`,
        ]);
    });
});
