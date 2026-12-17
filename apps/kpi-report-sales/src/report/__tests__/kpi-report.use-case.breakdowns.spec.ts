import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { ETimeZone } from '@lib/shared/lib/date';
import type { ReportGetFiltersDto } from '../dto/kpi-report-request.dto';
import type { ListElementRow } from '../../shared/lib/list-elements-batch.util';
import type { ReportViewOptions } from '../lib/report-view-options';
import { ReportKpiUseCase } from '../use-cases/kpi-report.use-case';

/**
 * Портал: звонок и презентация × план/факт, поля записи «Признаки события»
 * (PROPERTY_110) и «Тип клиента» (PROPERTY_111). Основной батч — 4 команды
 * на сотрудника.
 */
const LIST = {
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
                { code: 'xo', name: 'Холодный', bitrixId: 26 },
                { code: 'presentation', name: 'Презентация', bitrixId: 22 },
            ],
        },
        { code: 'sales_kpi_responsible', bitrixCamelId: 'PROPERTY_102' },
        { code: 'sales_kpi_event_date', bitrixCamelId: 'PROPERTY_103' },
        { code: 'sales_kpi_tags', bitrixCamelId: 'PROPERTY_110' },
        { code: 'sales_kpi_client_type', bitrixCamelId: 'PROPERTY_111' },
        { code: 'sales_kpi_crm', bitrixCamelId: 'PROPERTY_112' },
    ],
};

const MAIN_TOTALS: Record<string, number> = {
    user_1_action_call_plan: 5,
    user_1_action_call_done: 3,
    user_1_action_presentation_plan: 1,
    user_1_action_presentation_done: 2,
};

const row = (
    id: number,
    tags: string[],
    clientType?: string,
): ListElementRow => ({
    ID: String(id),
    PROPERTY_110: Object.fromEntries(tags.map((tag, i) => [`${id}${i}`, tag])),
    ...(clientType ? { PROPERTY_111: { [`9${id}`]: clientType } } : {}),
});

/** Запись с привязками CRM (`CO_…`, `D_…`). */
const bound = (
    id: number,
    tags: string[],
    clientType: string | undefined,
    refs: string[],
): ListElementRow => ({
    ...row(id, tags, clientType),
    PROPERTY_112: Object.fromEntries(refs.map((ref, i) => [`${id}${i}`, ref])),
});

const ROWS: Record<string, ListElementRow[]> = {
    bd_user_1_call_done: [
        row(1, ['taken_to_work'], 'state'),
        row(2, ['taken_to_work'], 'commerc'),
        row(3, [], 'state'),
    ],
    bd_user_1_presentation_done: [
        row(4, ['law_forum'], 'fiz'),
        row(5, [], undefined),
    ],
    // Записи сотрудника с автоматическими признаками (любой тип и действие).
    tg_user_1: [
        bound(6, ['taken_to_work'], 'state', ['CO_1']),
        bound(7, ['taken_to_work'], 'ip', ['CO_2', 'D_3']),
        // Тот же клиент второй записью (лид в работу + отчёт по ХО) — один.
        bound(8, ['taken_to_work', 'law_forum'], 'layer', ['CO_2']),
        row(9, ['taken_to_work'], undefined),
        bound(10, ['sent_to_decision'], 'commerc', ['CO_1', 'D_5']),
        bound(11, ['sent_to_decision'], 'state', ['CO_1', 'D_5']),
        bound(12, ['sent_to_decision'], 'state', ['CO_4', 'D_6']),
        // Клиент CO_9: «бюджет» раньше, «коммерция» позже (id меньше) —
        // корзина по последней по времени записи: коммерсы.
        {
            ...bound(14, ['taken_to_work'], 'state', ['CO_9']),
            PROPERTY_103: { '1': '10.06.2026 12:00:00' },
        },
        {
            ...bound(13, ['taken_to_work'], 'commerc', ['CO_9']),
            PROPERTY_103: { '1': '10.06.2026 15:00:00' },
        },
    ],
};

const TASKS: Record<string, unknown[]> = {
    tasks_user_1_0: [
        // Закрыта позже срока — просрочка.
        {
            id: '1',
            deadline: '2026-06-01T12:00:00+03:00',
            closedDate: '2026-06-01T15:00:00+03:00',
            realStatus: '5',
        },
        // Закрыта вовремя.
        {
            id: '2',
            deadline: '2026-06-01T12:00:00+03:00',
            closedDate: '2026-06-01T11:00:00+03:00',
            realStatus: '5',
        },
        // Открыта, срок прошёл — просрочка.
        { id: '3', deadline: '2026-06-01T18:00:00+03:00', realStatus: '2' },
    ],
};

function createMocks() {
    let pending: string[] = [];
    const add = (key: string) => {
        pending.push(key);
    };
    const api = {
        addCmdBatch: jest.fn<void, [string, string, Record<string, unknown>]>(
            add,
        ),
        callBatchWithConcurrency: jest.fn(() => {
            const keys = pending;
            pending = [];
            const result: Record<string, unknown> = {};
            const totals: Record<string, number> = {};
            for (const key of keys) {
                if (key.startsWith('bd_user_') || key.startsWith('tg_user_')) {
                    result[key] = ROWS[key] ?? [];
                    totals[key] = (ROWS[key] ?? []).length;
                } else if (key.startsWith('tasks_user_')) {
                    result[key] = { tasks: TASKS[key] ?? [] };
                } else {
                    result[key] = [];
                    totals[key] = MAIN_TOTALS[key] ?? 0;
                }
            }
            return Promise.resolve([
                { result, result_total: totals, result_error: [] },
            ] as unknown as IBitrixBatchResponseResult[]);
        }),
    };
    const getList = jest.fn<void, [string, Record<string, unknown>]>(add);
    const portalModel = {
        getHook: () => 'https://hook',
        getListByCode: (code: string) =>
            code === 'sales_kpi' ? LIST : undefined,
        getTimezone: jest.fn(() => ETimeZone.EUROPE_MOSCOW),
        getConfiguredSalesTaskGroupId: jest.fn<number | undefined, []>(
            () => 41,
        ),
    };
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                portal: { id: 1 },
                bitrix: { api, batch: { task: { getList } } },
                PortalModel: portalModel,
            }),
        ),
    };
    return { api, getList, pbx, portalModel };
}

const filters = (): ReportGetFiltersDto =>
    ({
        dateFrom: '2026-06-01',
        dateTo: '2026-06-01',
        departament: [{ ID: '1', NAME: 'Иван', LAST_NAME: 'Иванов' }],
    }) as ReportGetFiltersDto;

async function generate(
    mocks: ReturnType<typeof createMocks>,
    options?: ReportViewOptions,
) {
    const useCase = new ReportKpiUseCase();
    await useCase.init('a.bitrix24.ru', mocks.pbx as never, undefined, options);
    const report = await useCase.generateKpiReport(
        filters(),
        new Date('2026-06-02T09:00:00+03:00'),
    );
    return report[0].kpi;
}

const BREAKDOWNS: ReportViewOptions = {
    tagColumns: [
        {
            tag: 'taken_to_work',
            title: 'Взят в работу',
            indicators: ['call_done'],
        },
        {
            tag: 'law_forum',
            title: 'Юрфорум',
            indicators: ['presentation_done'],
        },
    ],
    clientTypeSplit: ['call_done__tag__taken_to_work', 'presentation_done'],
};

describe('ReportKpiUseCase: подколонки признаков и типа клиента', () => {
    it('без настроек — один батч, ни выборок записей, ни задач, колонок прежнее число', async () => {
        const mocks = createMocks();
        const kpi = await generate(mocks);

        expect(mocks.api.callBatchWithConcurrency).toHaveBeenCalledTimes(1);
        expect(mocks.api.addCmdBatch.mock.calls.map(call => call[0])).toEqual(
            Object.keys(MAIN_TOTALS),
        );
        expect(mocks.getList).not.toHaveBeenCalled();
        expect(kpi.some(item => item.id.includes('__'))).toBe(false);
        expect(mocks.portalModel.getTimezone).not.toHaveBeenCalled();
    });

    it('выборка записей только по источникам подколонок, с фильтром базовой колонки', async () => {
        const mocks = createMocks();
        await generate(mocks, BREAKDOWNS);

        const bd = mocks.api.addCmdBatch.mock.calls.filter(call =>
            call[0].startsWith('bd_user_'),
        );
        expect(bd.map(call => call[0])).toEqual([
            'bd_user_1_call_done',
            'bd_user_1_presentation_done',
        ]);
        const main = mocks.api.addCmdBatch.mock.calls.find(
            call => call[0] === 'user_1_action_call_done',
        );
        expect(bd[0][2].filter).toEqual(main?.[2].filter);
        // Звонок — IN по всем типам группы, как у основной команды.
        expect(bd[0][2].filter).toEqual(
            expect.objectContaining({ PROPERTY_101: [21, 26] }),
        );
        expect(bd[0][2].select).toEqual(['ID', 'PROPERTY_110', 'PROPERTY_111']);
    });

    it('счёт: признак, разрез подколонки признака и разрез показателя', async () => {
        const kpi = await generate(createMocks(), BREAKDOWNS);
        const count = new Map(kpi.map(item => [item.id, item.count]));
        const order = kpi.map(item => item.id);

        expect(count.get('call_done')).toBe(3);
        expect(count.get('call_done__tag__taken_to_work')).toBe(2);
        expect(count.get('call_done__tag__taken_to_work__ct__state')).toBe(1);
        expect(count.get('call_done__tag__taken_to_work__ct__commerc')).toBe(1);
        expect(count.get('call_done__tag__taken_to_work__ct__other')).toBe(0);
        expect(count.get('presentation_done__ct__other')).toBe(2);
        expect(count.get('presentation_done__tag__law_forum')).toBe(1);
        expect(order.indexOf('call_done__tag__taken_to_work')).toBe(
            order.indexOf('call_done') + 1,
        );
        const tagged = kpi.find(
            item => item.id === 'presentation_done__tag__law_forum',
        );
        expect(tagged?.action.name).toBe('Презентация в т. ч. Юрфорум');
    });
});

describe('ReportKpiUseCase: «Взято в работу» и «На решение»', () => {
    const TAG_VIEW: ReportViewOptions = {
        takenToWorkEnabled: true,
        sentToDecisionEnabled: true,
    };

    it('одна выборка на сотрудника по обоим признакам: сотрудник, период, признаки', async () => {
        const mocks = createMocks();
        await generate(mocks, TAG_VIEW);

        const tg = mocks.api.addCmdBatch.mock.calls.filter(call =>
            call[0].startsWith('tg_user_'),
        );
        expect(tg.map(call => call[0])).toEqual(['tg_user_1']);
        const main = mocks.api.addCmdBatch.mock.calls.find(
            call => call[0] === 'user_1_action_call_done',
        )?.[2].filter as Record<string, unknown>;
        expect(tg[0][2].filter).toEqual({
            PROPERTY_102: main.PROPERTY_102,
            '>PROPERTY_103': main['>PROPERTY_103'],
            '<PROPERTY_103': main['<PROPERTY_103'],
            '=PROPERTY_110': ['taken_to_work', 'sent_to_decision'],
        });
        expect(tg[0][2].select).toEqual([
            'ID',
            'PROPERTY_110',
            'PROPERTY_111',
            'PROPERTY_112',
            'PROPERTY_103',
        ]);
    });

    it('счёт: всего, бюджет, коммерция (ИП и адвокаты — коммерция), «На решение»; колонки в конце', async () => {
        const kpi = await generate(createMocks(), {
            ...TAG_VIEW,
            tasksOverdueEnabled: true,
        });
        const count = new Map(kpi.map(item => [item.id, item.count]));

        // Различные клиенты: CO_1, CO_2 (две записи), CO_9 (две), запись без
        // привязки; корзина — по последней записи клиента.
        expect(count.get('taken_to_work')).toBe(4);
        expect(count.get('taken_to_work__ct__state')).toBe(1);
        expect(count.get('taken_to_work__ct__commerc')).toBe(2);
        // Различные сделки: D_5 (две записи) и D_6.
        expect(count.get('sent_to_decision')).toBe(2);
        expect(kpi.slice(-5).map(item => item.id)).toEqual([
            'taken_to_work',
            'taken_to_work__ct__state',
            'taken_to_work__ct__commerc',
            'sent_to_decision',
            'tasks_overdue',
        ]);
        expect(
            kpi.find(item => item.id === 'taken_to_work__ct__commerc')?.action
                .name,
        ).toBe('Взято в работу: коммерсы');
    });

    it('коммерция по настройке портала: только Коммерческие', async () => {
        const kpi = await generate(createMocks(), {
            takenToWorkEnabled: true,
            takenToWorkCommerceTypes: ['commerc'],
        });
        const count = new Map(kpi.map(item => [item.id, item.count]));

        // CO_2 (последняя — адвокаты) больше не коммерция; CO_9 — Коммерческие.
        expect(count.get('taken_to_work__ct__commerc')).toBe(1);
        expect(count.has('sent_to_decision')).toBe(false);
    });

    it('только «На решение» — без разреза и без колонок «Взято в работу»', async () => {
        const kpi = await generate(createMocks(), {
            sentToDecisionEnabled: true,
        });
        const ids = kpi.map(item => item.id);

        expect(ids.filter(id => id.startsWith('taken_to_work'))).toEqual([]);
        expect(ids[ids.length - 1]).toBe('sent_to_decision');
    });
});

describe('ReportKpiUseCase: «Просрочено (задачи)»', () => {
    it('задачи группы обзвона сотрудника со сроком в периоде; колонка последняя', async () => {
        const mocks = createMocks();
        const kpi = await generate(mocks, { tasksOverdueEnabled: true });

        expect(kpi[kpi.length - 1]).toEqual(
            expect.objectContaining({ id: 'tasks_overdue', count: 2 }),
        );
        expect(mocks.getList).toHaveBeenCalledTimes(1);
        expect(mocks.getList.mock.calls[0][1]).toEqual({
            RESPONSIBLE_ID: '1',
            GROUP_ID: 41,
            '>=DEADLINE': '2026-06-01',
            '<DEADLINE': '2026-06-02',
            '>ID': 0,
        });
    });

    it('группа обзвона у портала не задана — в Битрикс за задачами не ходим, 0', async () => {
        const mocks = createMocks();
        mocks.portalModel.getConfiguredSalesTaskGroupId.mockReturnValue(
            undefined,
        );
        const kpi = await generate(mocks, { tasksOverdueEnabled: true });

        expect(kpi[kpi.length - 1]).toEqual(
            expect.objectContaining({ id: 'tasks_overdue', count: 0 }),
        );
        expect(mocks.getList).not.toHaveBeenCalled();
    });
});
