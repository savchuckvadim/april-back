import { Logger } from '@nestjs/common';
import type { KpiEventFactRecord } from '@lib/kpi-day-store';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { StoredReportFacts } from '../../day-store/lib/stored-report.util';
import {
    KPI_CLOSED_PERIOD_TTL_SECONDS,
    KPI_RESULT_TTL_SECONDS,
} from '../constants/report-queue.const';
import type { ReportGetFiltersDto } from '../dto/kpi-report-request.dto';
import { ReportKpiUseCase } from '../use-cases/kpi-report.use-case';

const DOMAIN = 'example.bitrix24.ru';

/** Список sales_kpi: (plan|done) × (call|presentation) — 4 колонки. */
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
            items: [
                { code: 'call', name: 'Звонок', bitrixId: 21 },
                { code: 'presentation', name: 'Презентация', bitrixId: 22 },
            ],
        },
        { code: 'sales_kpi_responsible', bitrixCamelId: 'PROPERTY_102' },
        { code: 'sales_kpi_event_date', bitrixCamelId: 'PROPERTY_103' },
    ],
};

const TOTALS = {
    user_1_action_call_plan: 9,
    user_1_action_call_done: 9,
    user_1_action_presentation_plan: 9,
    user_1_action_presentation_done: 9,
};

const batchChunk = (): IBitrixBatchResponseResult =>
    ({
        result: Object.fromEntries(Object.keys(TOTALS).map(key => [key, []])),
        result_total: TOTALS,
        result_error: [],
        result_next: [],
    }) as unknown as IBitrixBatchResponseResult;

const record = (
    eventType: string,
    eventAction: string,
): KpiEventFactRecord => ({
    elementId: Math.floor(Math.random() * 1e6),
    eventAt: '2026-06-10 10:00:00',
    eventDay: '2026-06-10',
    planDay: null,
    responsibleId: 1,
    eventType,
    eventAction,
    clientType: null,
    tags: [],
    companyId: null,
    leadId: null,
    dealId: null,
});

const FACTS: StoredReportFacts = {
    events: [
        record('call', 'done'),
        record('call', 'done'),
        record('presentation', 'plan'),
    ],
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

const setup = (on: boolean, facts: StoredReportFacts | null) => {
    const api = {
        addCmdBatch: jest.fn(),
        callBatchWithConcurrency: jest.fn(() =>
            Promise.resolve([batchChunk()]),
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
                },
            }),
        ),
    };
    const cache = { setReady: jest.fn(() => Promise.resolve(undefined)) };
    const store = {
        isOn: jest.fn(() => Promise.resolve(on)),
        eventFacts: jest.fn(() => Promise.resolve(facts)),
        requestReread: jest.fn(() => Promise.resolve()),
    };
    return { api, pbx, cache, store };
};

const countsOf = (report: { kpi: { id: string; count: number }[] }[]) =>
    new Map(report[0].kpi.map(kpi => [kpi.id, kpi.count]));

describe('ReportKpiUseCase: режим хранилища показателей по дням', () => {
    it('on и дни готовы — числа из хранилища, батч в Битрикс не уходит; ключ с хвостом ds, TTL буфера', async () => {
        const { api, pbx, cache, store } = setup(true, FACTS);
        const useCase = new ReportKpiUseCase();
        await useCase.init(
            DOMAIN,
            pbx as never,
            cache as never,
            undefined,
            store,
        );

        const report = await useCase.generateKpiReport(filters());

        expect(api.addCmdBatch).not.toHaveBeenCalled();
        expect(api.callBatchWithConcurrency).not.toHaveBeenCalled();
        const counts = countsOf(report);
        expect(counts.get('call_done')).toBe(2);
        expect(counts.get('presentation_plan')).toBe(1);
        expect(counts.get('call_plan')).toBe(0);
        expect(report[0].userName).toBe('Иван Иванов');
        expect(store.eventFacts).toHaveBeenCalledWith(
            expect.objectContaining({
                domain: DOMAIN,
                from: '2026-06-01',
                to: '2026-06-30',
                userIds: ['1'],
                dueActionCodes: null,
            }),
        );
        expect(cache.setReady).toHaveBeenCalledWith(
            'kpi-report',
            DOMAIN,
            'v3:result:2026-06-01_2026-06-30:1:ds',
            report,
            KPI_RESULT_TTL_SECONDS,
        );
        expect(useCase.computedFromStore()).toBe(true);
    });

    it('on, но хранилищу нельзя верить — старый путь из Битрикса, ключ всё равно с хвостом ds', async () => {
        const { api, pbx, cache, store } = setup(true, null);
        const useCase = new ReportKpiUseCase();
        await useCase.init(
            DOMAIN,
            pbx as never,
            cache as never,
            undefined,
            store,
        );

        const report = await useCase.generateKpiReport(
            filters(),
            new Date(2026, 11, 14),
        );

        expect(api.callBatchWithConcurrency).toHaveBeenCalled();
        expect(countsOf(report).get('call_done')).toBe(9);
        expect(cache.setReady).toHaveBeenCalledWith(
            'kpi-report',
            DOMAIN,
            'v3:result:2026-06-01_2026-06-30:1:ds',
            report,
            KPI_CLOSED_PERIOD_TTL_SECONDS,
        );
        expect(useCase.computedFromStore()).toBe(false);
    });

    it('режим не on — хранилище не спрашивается, ключ прежний', async () => {
        const { api, pbx, cache, store } = setup(false, FACTS);
        const useCase = new ReportKpiUseCase();
        await useCase.init(
            DOMAIN,
            pbx as never,
            cache as never,
            undefined,
            store,
        );

        await useCase.generateKpiReport(filters());

        expect(store.eventFacts).not.toHaveBeenCalled();
        expect(api.callBatchWithConcurrency).toHaveBeenCalled();
        const calls = cache.setReady.mock.calls as unknown as unknown[][];
        expect(calls[0][2]).toBe('v3:result:2026-06-01_2026-06-30:1');
    });

    it('без источника (самопроверка) — всегда старый путь', async () => {
        const { api, pbx } = setup(true, FACTS);
        const useCase = new ReportKpiUseCase();
        await useCase.init(DOMAIN, pbx as never);
        await useCase.generateKpiReport(filters());
        expect(api.callBatchWithConcurrency).toHaveBeenCalled();
    });

    it('«Пересчитать» при on — перечитка джобой очереди хранилища, этот раз из Битрикса', async () => {
        const { api, pbx, cache, store } = setup(true, FACTS);
        const useCase = new ReportKpiUseCase();
        await useCase.init(
            DOMAIN,
            pbx as never,
            cache as never,
            undefined,
            store,
        );

        const report = await useCase.generateKpiReport(filters(), new Date(), {
            forceRefresh: true,
        });

        expect(store.requestReread).toHaveBeenCalledWith(
            expect.objectContaining({
                domain: DOMAIN,
                from: '2026-06-01',
                to: '2026-06-30',
            }),
            'events',
        );
        expect(store.eventFacts).not.toHaveBeenCalled();
        expect(api.callBatchWithConcurrency).toHaveBeenCalled();
        expect(countsOf(report).get('call_done')).toBe(9);
        expect(useCase.computedFromStore()).toBe(false);
    });

    it('режим из задачи воркера: флаг dayStore — настройка не перечитывается', async () => {
        const { api, pbx, store } = setup(false, FACTS);
        const useCase = new ReportKpiUseCase();
        await useCase.init(DOMAIN, pbx as never, undefined, undefined, store);

        await useCase.generateKpiReport(filters(), new Date(), {
            dayStore: true,
        });

        expect(store.isOn).not.toHaveBeenCalled();
        expect(store.eventFacts).toHaveBeenCalled();
        expect(api.callBatchWithConcurrency).not.toHaveBeenCalled();
    });

    it('любой сбой пути хранилища — отчёт из Битрикса, а не ошибка', async () => {
        const { api, pbx, store } = setup(true, FACTS);
        store.eventFacts.mockRejectedValue(new Error('Prisma: таймаут'));
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const useCase = new ReportKpiUseCase();
        await useCase.init(DOMAIN, pbx as never, undefined, undefined, store);

        const report = await useCase.generateKpiReport(filters());

        expect(api.callBatchWithConcurrency).toHaveBeenCalled();
        expect(countsOf(report).get('call_done')).toBe(9);
        warn.mockRestore();
    });
});
