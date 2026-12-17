import { EventReportContext } from '../services/context/event-report.context';
import { EventReportKpiPayloadBuilder } from '../services/kpi-list/event-report-kpi-payload.builder';
import { KPI_HISTORY_CMD } from '../services/kpi-list/history/kpi-history.reader';
import { EventReportKpiHistorySignsService } from '../services/kpi-list/history/kpi-history-signs.service';
import type { KpiEventPayload } from '../../shared/kpi-list-flow/type/kpi-event-payload.type';

/**
 * «Взят в работу» и «На решение» по истории клиента в «ОП KPI» (решения
 * владельца 17.12.2026): когда история читается, что ставится на записи
 * отчёта и что происходит при сбое чтения.
 */
const NOW = new Date('2026-12-17T09:00:00.000Z');
const ME = 10;
const OTHER = 20;

const listField = (
    code: string,
    property: string,
    items: { code: string; bitrixId: number }[] = [],
) => ({
    code: `sales_kpi_${code}`,
    bitrixId: property,
    bitrixCamelId: property,
    items,
});

const LIST = {
    group: 'sales',
    type: 'kpi',
    bitrixId: 77,
    bitrixfields: [
        listField('crm', 'PROPERTY_1'),
        listField('responsible', 'PROPERTY_2'),
        listField('event_date', 'PROPERTY_3'),
        listField('event_type', 'PROPERTY_4', [
            { code: 'call', bitrixId: 41 },
            { code: 'call_in_progress', bitrixId: 42 },
        ]),
        listField('event_action', 'PROPERTY_5', [
            { code: 'plan', bitrixId: 51 },
            { code: 'done', bitrixId: 52 },
        ]),
        listField('op_work_status', 'PROPERTY_6', [
            { code: 'op_status_in_work', bitrixId: 60 },
        ]),
    ],
};

/** Поле «ОП Статус Работы» компании: «Отказ» — пункт 801. */
const COMPANY_WORK_STATUS = {
    code: 'op_work_status',
    bitrixId: 'WORK_STATUS',
    items: [
        { code: 'work', bitrixId: 800 },
        { code: 'op_status_fail', bitrixId: 801 },
    ],
};

const portal = {
    getPortal: () => ({ domain: 'alfacentr.bitrix24.ru' }),
    getTimezone: () => 'Europe/Moscow',
    getListByCode: () => LIST,
    getIdByCodeFieldList: (list: typeof LIST, code: string) =>
        list.bitrixfields.find(entry => entry.code === `sales_kpi_${code}`),
    getEntityFieldByCode: (entity: string, code: string) =>
        entity === 'company' && code === 'op_work_status'
            ? COMPANY_WORK_STATUS
            : undefined,
    getFieldBitrixId: (field: { bitrixId: string }) =>
        `UF_CRM_${field.bitrixId}`,
};

interface Row {
    responsible: number;
    date: string;
    type: number;
    action: number;
    name?: string;
}

let rowId = 100;
const row = (input: Row) => ({
    ID: String(rowId++),
    NAME: input.name ?? 'Звонок',
    PROPERTY_2: { '1': String(input.responsible) },
    PROPERTY_3: { '1': input.date },
    PROPERTY_4: { '1': String(input.type) },
    PROPERTY_5: { '1': String(input.action) },
});

/** Параметры команды lists.element.get, которые проверяют тесты. */
interface ListGetParams {
    filter: Record<string, string>;
}

const makeBitrix = (
    answer: Record<string, unknown[]> | Error = {},
): {
    bitrix: object;
    get: jest.Mock<void, [string, ListGetParams]>;
} => {
    const get = jest.fn<void, [string, ListGetParams]>();
    return {
        get,
        bitrix: {
            batch: { listItem: { get } },
            api: {
                callBatchWithConcurrency: jest.fn(() =>
                    answer instanceof Error
                        ? Promise.reject(answer)
                        : Promise.resolve([{ result: answer }]),
                ),
            },
        },
    };
};

interface CtxOver {
    eventType?: string;
    planType?: string;
    resultStatus?: string;
    baseDealId?: string | null;
    company?: Record<string, unknown>;
    /** Отметка «презентация проведена»; с presDealId — плановая презентация. */
    presentationDone?: boolean;
    presDealId?: string;
}

const makeCtx = (over: CtxOver = {}) =>
    new EventReportContext(
        {
            domain: 'alfacentr.bitrix24.ru',
            currentTask: { eventType: over.eventType ?? 'warm' },
            presentation: {
                isPresentationDone: over.presentationDone ?? false,
            },
            report: {
                resultStatus: over.resultStatus ?? 'result',
                workStatus: { current: { code: 'inJob' } },
            },
            plan: {
                isActive: true,
                isPlanned: true,
                type: { current: { code: over.planType ?? 'warm' } },
                deadline: '20.12.2026 10:00:00',
                responsibility: { ID: ME },
            },
        } as never,
        portal as never,
        {
            entityType: 'company',
            entityId: 700,
            company: over.company ?? { ID: '700' },
            currentBaseDeal:
                over.baseDealId === null
                    ? null
                    : { ID: over.baseDealId ?? '50' },
            currentPresDeal: over.presDealId ? { ID: over.presDealId } : null,
        } as never,
        NOW,
    );

const pauseDays = jest.fn(() => Promise.resolve(90));

const apply = async (ctx: EventReportContext, bitrix: object) => {
    await new EventReportKpiHistorySignsService(
        bitrix as never,
        portal as never,
    ).apply(ctx, { pauseDays });
    return new EventReportKpiPayloadBuilder(portal as never, ctx, {
        baseDealId: ctx.currentBaseDeal ? String(ctx.currentBaseDeal.ID) : null,
        newPlanPresDealId: null,
        newUnplannedPresDealId: null,
    }).buildAll();
};

const tagsOf = (
    payloads: KpiEventPayload[],
    eventType: string,
    action: string,
): string[] | undefined =>
    payloads.find(
        p =>
            p.items.event_type === eventType && p.items.event_action === action,
    )?.values.tags;

beforeEach(() => pauseDays.mockClear());

describe('EventReportKpiHistorySignsService — «Взят в работу»', () => {
    it('последнюю запись по компании сделал другой — признак на «состоялся», не на плане', async () => {
        const { bitrix, get } = makeBitrix({
            [KPI_HISTORY_CMD.company]: [
                row({
                    responsible: OTHER,
                    date: '01.12.2026 10:00:00',
                    type: 41,
                    action: 52,
                }),
            ],
        });
        const payloads = await apply(makeCtx(), bitrix);

        expect(get).toHaveBeenCalledTimes(1);
        expect(get.mock.calls[0]?.[1]).toMatchObject({
            filter: { '=PROPERTY_1': 'CO_700' },
        });
        expect(tagsOf(payloads, 'call', 'done')).toEqual(['taken_to_work']);
        expect(tagsOf(payloads, 'call', 'plan')).toBeUndefined();
    });

    it('последняя запись своя и свежая — без признака', async () => {
        const { bitrix } = makeBitrix({
            [KPI_HISTORY_CMD.company]: [
                row({
                    responsible: ME,
                    date: '15.12.2026 10:00:00',
                    type: 41,
                    action: 52,
                }),
            ],
        });
        const payloads = await apply(makeCtx(), bitrix);

        expect(tagsOf(payloads, 'call', 'done')).toBeUndefined();
    });

    it('компания в отказе по статусу карточки — признак', async () => {
        const { bitrix } = makeBitrix({
            [KPI_HISTORY_CMD.company]: [
                row({
                    responsible: OTHER,
                    date: '15.12.2026 10:00:00',
                    type: 41,
                    action: 52,
                }),
            ],
        });
        const payloads = await apply(
            makeCtx({ company: { ID: '700', UF_CRM_WORK_STATUS: '801' } }),
            bitrix,
        );

        expect(tagsOf(payloads, 'call', 'done')).toEqual(['taken_to_work']);
    });

    it('давно без записей (пауза из настройки) — признак', async () => {
        const { bitrix } = makeBitrix({
            [KPI_HISTORY_CMD.company]: [
                row({
                    responsible: ME,
                    date: '01.06.2026 10:00:00',
                    type: 41,
                    action: 52,
                }),
            ],
        });
        const payloads = await apply(makeCtx(), bitrix);

        expect(pauseDays).toHaveBeenCalledTimes(1);
        expect(tagsOf(payloads, 'call', 'done')).toEqual(['taken_to_work']);
    });

    it('история не прочиталась — признака нет, отчёт собирается', async () => {
        const { bitrix } = makeBitrix(new Error('Батч-чанк не выполнен'));
        const payloads = await apply(
            makeCtx({ company: { ID: '700', UF_CRM_WORK_STATUS: '801' } }),
            bitrix,
        );

        expect(tagsOf(payloads, 'call', 'done')).toBeUndefined();
        expect(payloads.length).toBeGreaterThan(0);
    });

    it('ХО «в работе» — признак по старому правилу, история не читается', async () => {
        const { bitrix, get } = makeBitrix();
        const payloads = await apply(makeCtx({ eventType: 'xo' }), bitrix);

        expect(get).not.toHaveBeenCalled();
        expect(pauseDays).not.toHaveBeenCalled();
        expect(tagsOf(payloads, 'xo', 'done')).toEqual(['taken_to_work']);
    });

    it('недозвон — ни запроса, ни признака', async () => {
        const { bitrix, get } = makeBitrix();
        const payloads = await apply(
            makeCtx({ resultStatus: 'noresult' }),
            bitrix,
        );

        expect(get).not.toHaveBeenCalled();
        expect(
            payloads.every(payload => payload.values.tags === undefined),
        ).toBe(true);
    });
});

/** Сколько записей отчёта несут «Взят в работу». */
const takenCount = (payloads: KpiEventPayload[]): number =>
    payloads.filter(payload => payload.values.tags?.includes('taken_to_work'))
        .length;

describe('EventReportKpiHistorySignsService — «Взят в работу» на презентации', () => {
    const otherOnly = () =>
        makeBitrix({
            [KPI_HISTORY_CMD.company]: [
                row({
                    responsible: OTHER,
                    date: '01.12.2026 10:00:00',
                    type: 41,
                    action: 52,
                }),
            ],
        });

    it('проведённая презентация, назначен следующий шаг, клиент новый — признак на «Презентация состоялась»', async () => {
        const { bitrix, get } = otherOnly();
        const payloads = await apply(
            makeCtx({
                eventType: 'presentation',
                presentationDone: true,
                presDealId: '77',
            }),
            bitrix,
        );

        expect(get).toHaveBeenCalledTimes(1);
        expect(tagsOf(payloads, 'presentation', 'done')).toEqual([
            'taken_to_work',
        ]);
        expect(takenCount(payloads)).toBe(1);
    });

    it('спонтанная презентация на звонке — один признак, на записи звонка', async () => {
        const { bitrix } = otherOnly();
        const payloads = await apply(
            makeCtx({ eventType: 'warm', presentationDone: true }),
            bitrix,
        );

        expect(tagsOf(payloads, 'call', 'done')).toEqual(['taken_to_work']);
        expect(tagsOf(payloads, 'presentation', 'done')).toBeUndefined();
        expect(takenCount(payloads)).toBe(1);
    });

    it('презентация у своего клиента (своя запись свежая) — без признака', async () => {
        const { bitrix } = makeBitrix({
            [KPI_HISTORY_CMD.company]: [
                row({
                    responsible: ME,
                    date: '10.12.2026 10:00:00',
                    type: 41,
                    action: 52,
                }),
                row({
                    responsible: OTHER,
                    date: '15.12.2026 10:00:00',
                    type: 41,
                    action: 52,
                }),
            ],
        });
        const payloads = await apply(
            makeCtx({
                eventType: 'presentation',
                presentationDone: true,
                presDealId: '77',
            }),
            bitrix,
        );

        expect(takenCount(payloads)).toBe(0);
    });

    it('ХО со спонтанной презентацией — старое правило, один признак на записи ХО', async () => {
        const { bitrix, get } = makeBitrix();
        const payloads = await apply(
            makeCtx({ eventType: 'xo', presentationDone: true }),
            bitrix,
        );

        expect(get).not.toHaveBeenCalled();
        expect(tagsOf(payloads, 'xo', 'done')).toEqual(['taken_to_work']);
        expect(takenCount(payloads)).toBe(1);
    });
});

describe('EventReportKpiHistorySignsService — «На решение»', () => {
    const decisionPlan = (responsible: number, date: string) =>
        row({ responsible, date, type: 42, action: 51 });
    const refinePlan = (date: string) =>
        row({
            responsible: OTHER,
            date,
            type: 41,
            action: 51,
            name: 'Доработка: Договор',
        });

    it('первый звонок по решению по сделке — признак на плане', async () => {
        const { bitrix, get } = makeBitrix({
            [KPI_HISTORY_CMD.company]: [],
            [KPI_HISTORY_CMD.deal]: [],
        });
        const payloads = await apply(makeCtx({ planType: 'hot' }), bitrix);

        expect(get.mock.calls.map(call => call[1].filter)).toContainEqual({
            '=PROPERTY_1': 'D_50',
        });
        expect(tagsOf(payloads, 'call_in_progress', 'plan')).toEqual([
            'sent_to_decision',
        ]);
    });

    it('повторный в том же заходе — без признака', async () => {
        const { bitrix } = makeBitrix({
            [KPI_HISTORY_CMD.company]: [],
            [KPI_HISTORY_CMD.deal]: [decisionPlan(ME, '10.12.2026 10:00:00')],
        });
        const payloads = await apply(makeCtx({ planType: 'hot' }), bitrix);

        expect(tagsOf(payloads, 'call_in_progress', 'plan')).toBeUndefined();
    });

    it('после доработки снова на решение — признак', async () => {
        const { bitrix } = makeBitrix({
            [KPI_HISTORY_CMD.company]: [],
            [KPI_HISTORY_CMD.deal]: [
                refinePlan('12.12.2026 10:00:00'),
                decisionPlan(ME, '10.12.2026 10:00:00'),
            ],
        });
        const payloads = await apply(makeCtx({ planType: 'hot' }), bitrix);

        expect(tagsOf(payloads, 'call_in_progress', 'plan')).toEqual([
            'sent_to_decision',
        ]);
    });

    it('переданная сделка — у нового менеджера первый', async () => {
        const { bitrix } = makeBitrix({
            [KPI_HISTORY_CMD.company]: [],
            [KPI_HISTORY_CMD.deal]: [
                decisionPlan(OTHER, '10.12.2026 10:00:00'),
            ],
        });
        const payloads = await apply(makeCtx({ planType: 'hot' }), bitrix);

        expect(tagsOf(payloads, 'call_in_progress', 'plan')).toEqual([
            'sent_to_decision',
        ]);
    });

    it('сделка создаётся этим отчётом — первый заход без запроса истории сделки', async () => {
        const { bitrix, get } = makeBitrix({ [KPI_HISTORY_CMD.company]: [] });
        const payloads = await apply(
            makeCtx({ planType: 'hot', baseDealId: null }),
            bitrix,
        );

        expect(get.mock.calls.map(call => call[0])).toEqual([
            KPI_HISTORY_CMD.company,
        ]);
        expect(tagsOf(payloads, 'call_in_progress', 'plan')).toEqual([
            'sent_to_decision',
        ]);
    });

    it('история сделки не прочиталась — без признака', async () => {
        const { bitrix } = makeBitrix(new Error('timeout'));
        const payloads = await apply(makeCtx({ planType: 'hot' }), bitrix);

        expect(tagsOf(payloads, 'call_in_progress', 'plan')).toBeUndefined();
    });

    it('план другого типа — «На решение» не ставится', async () => {
        const { bitrix } = makeBitrix({
            [KPI_HISTORY_CMD.company]: [
                row({
                    responsible: ME,
                    date: '15.12.2026 10:00:00',
                    type: 41,
                    action: 52,
                }),
            ],
        });
        const payloads = await apply(makeCtx({ planType: 'warm' }), bitrix);

        expect(
            payloads.some(payload =>
                payload.values.tags?.includes('sent_to_decision'),
            ),
        ).toBe(false);
    });
});
