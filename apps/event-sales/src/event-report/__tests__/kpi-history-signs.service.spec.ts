import { EventReportContext } from '../services/context/event-report.context';
import { EventReportKpiPayloadBuilder } from '../services/kpi-list/event-report-kpi-payload.builder';
import { KPI_HISTORY_CMD } from '../services/kpi-list/history/kpi-history.reader';
import { EventReportKpiHistorySignsService } from '../services/kpi-list/history/kpi-history-signs.service';
import type { KpiEventPayload } from '../../shared/kpi-list-flow/type/kpi-event-payload.type';

/**
 * «Взят в работу» и «На решение» по истории клиента в «ОП KPI» (решения
 * владельца 17.12.2026, ревью): рубильник портала, когда история
 * читается, что ставится на записи отчёта и что при сбое чтения.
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

const FIELDS = [
    listField('crm', 'PROPERTY_1'),
    listField('responsible', 'PROPERTY_2'),
    listField('event_date', 'PROPERTY_3'),
    listField('event_type', 'PROPERTY_4', [
        { code: 'call', bitrixId: 41 },
        { code: 'call_in_progress', bitrixId: 42 },
        { code: 'ev_fail', bitrixId: 43 },
    ]),
    listField('event_action', 'PROPERTY_5', [
        { code: 'plan', bitrixId: 51 },
        { code: 'done', bitrixId: 52 },
    ]),
    listField('op_work_status', 'PROPERTY_6', [
        { code: 'op_status_in_work', bitrixId: 60 },
        { code: 'op_status_fail', bitrixId: 61 },
    ]),
    listField('tags', 'PROPERTY_7'),
];

const listOf = (fields = FIELDS) => ({
    group: 'sales',
    type: 'kpi',
    bitrixId: 77,
    bitrixfields: fields,
});

/** Поле «ОП Статус Работы» компании: «Отказ» — пункт 801. */
const COMPANY_WORK_STATUS = {
    code: 'op_work_status',
    bitrixId: 'WORK_STATUS',
    items: [
        { code: 'work', bitrixId: 800 },
        { code: 'op_status_fail', bitrixId: 801 },
    ],
};

const makePortal = (list = listOf()) => ({
    getPortal: () => ({ domain: 'alfacentr.bitrix24.ru' }),
    getTimezone: () => 'Europe/Moscow',
    getListByCode: () => list,
    getIdByCodeFieldList: (target: typeof list, code: string) =>
        target.bitrixfields.find(entry => entry.code === `sales_kpi_${code}`),
    getEntityFieldByCode: (entity: string, code: string) =>
        entity === 'company' && code === 'op_work_status'
            ? COMPANY_WORK_STATUS
            : undefined,
    getFieldBitrixId: (field: { bitrixId: string }) =>
        `UF_CRM_${field.bitrixId}`,
});
const portal = makePortal();

interface Row {
    responsible: number;
    date: string;
    type: number;
    action: number;
    status?: number;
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
    PROPERTY_6: { '1': String(input.status ?? 60) },
});
/** Состоявшийся звонок. */
const done = (responsible: number, date: string) =>
    row({ responsible, date, type: 41, action: 52 });

/** Параметры команды lists.element.get, которые проверяют тесты. */
interface ListGetParams {
    filter: Record<string, unknown>;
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

/** Ответ с пустыми выборками, поверх — переданные. */
const answer = (over: Record<string, unknown[]> = {}) => ({
    [KPI_HISTORY_CMD.companyDone]: [],
    [KPI_HISTORY_CMD.ownRecentDone]: [],
    [KPI_HISTORY_CMD.dealPlans]: [],
    [KPI_HISTORY_CMD.ownDecisionPlans]: [],
    ...over,
});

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

const enabled = jest.fn(() => Promise.resolve(true));
const pauseDays = jest.fn(() => Promise.resolve(90));

const apply = async (
    ctx: EventReportContext,
    bitrix: object,
    servicePortal: object = portal,
) => {
    await new EventReportKpiHistorySignsService(
        bitrix as never,
        servicePortal as never,
    ).apply(ctx, { enabled, pauseDays });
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

/** Сколько записей отчёта несут признак. */
const countOf = (payloads: KpiEventPayload[], tag: string): number =>
    payloads.filter(payload => payload.values.tags?.includes(tag)).length;

beforeEach(() => {
    enabled.mockClear();
    enabled.mockResolvedValue(true);
    pauseDays.mockClear();
});

describe('EventReportKpiHistorySignsService — рубильник и поля списка', () => {
    it('рубильник выключен — история не читается, новых признаков нет', async () => {
        enabled.mockResolvedValue(false);
        const { bitrix, get } = makeBitrix(answer());
        const payloads = await apply(makeCtx({ planType: 'hot' }), bitrix);

        expect(get).not.toHaveBeenCalled();
        expect(countOf(payloads, 'taken_to_work')).toBe(0);
        expect(countOf(payloads, 'sent_to_decision')).toBe(0);
    });

    it('рубильник выключен — старое правило ХО работает как раньше', async () => {
        enabled.mockResolvedValue(false);
        const { bitrix } = makeBitrix();
        const payloads = await apply(makeCtx({ eventType: 'xo' }), bitrix);

        expect(tagsOf(payloads, 'xo', 'done')).toEqual(['taken_to_work']);
    });

    it('в слепке нет пункта действия «состоялся» — признаков нет, запросов нет', async () => {
        const { bitrix, get } = makeBitrix(answer());
        const noDone = makePortal(
            listOf(
                FIELDS.map(item =>
                    item.code === 'sales_kpi_event_action'
                        ? {
                              ...item,
                              items: item.items.filter(
                                  entry => entry.code !== 'done',
                              ),
                          }
                        : item,
                ),
            ),
        );
        const payloads = await apply(
            makeCtx({ planType: 'hot' }),
            bitrix,
            noDone,
        );

        expect(get).not.toHaveBeenCalled();
        expect(countOf(payloads, 'taken_to_work')).toBe(0);
        expect(countOf(payloads, 'sent_to_decision')).toBe(0);
    });

    it('в списке KPI нет поля «Признаки события» — история не читается', async () => {
        const { bitrix, get } = makeBitrix(answer());
        const noTags = makePortal(
            listOf(FIELDS.filter(item => item.code !== 'sales_kpi_tags')),
        );
        await apply(makeCtx({ planType: 'hot' }), bitrix, noTags);

        expect(get).not.toHaveBeenCalled();
    });
});

describe('EventReportKpiHistorySignsService — «Взят в работу»', () => {
    it('передача клиента: последнее событие провёл другой — признак на «состоялся», не на плане', async () => {
        const { bitrix, get } = makeBitrix(
            answer({
                [KPI_HISTORY_CMD.companyDone]: [
                    done(OTHER, '01.12.2026 10:00:00'),
                ],
            }),
        );
        const payloads = await apply(makeCtx(), bitrix);

        expect(get.mock.calls.map(call => call[0])).toEqual([
            KPI_HISTORY_CMD.companyDone,
            KPI_HISTORY_CMD.ownRecentDone,
        ]);
        expect(tagsOf(payloads, 'call', 'done')).toEqual(['taken_to_work']);
        expect(tagsOf(payloads, 'call', 'plan')).toBeUndefined();
    });

    it('первый звонок — недозвон, второй состоялся: признак', async () => {
        // Недозвоны в выборку «состоялся» не попадают — по компании пусто.
        const { bitrix } = makeBitrix(answer());
        const payloads = await apply(makeCtx(), bitrix);

        expect(tagsOf(payloads, 'call', 'done')).toEqual(['taken_to_work']);
    });

    it('своё свежее событие (точная выборка) — без признака', async () => {
        const { bitrix } = makeBitrix(
            answer({
                [KPI_HISTORY_CMD.companyDone]: [
                    done(OTHER, '15.12.2026 10:00:00'),
                ],
                [KPI_HISTORY_CMD.ownRecentDone]: [
                    done(ME, '01.11.2026 10:00:00'),
                ],
            }),
        );
        const payloads = await apply(makeCtx(), bitrix);

        expect(tagsOf(payloads, 'call', 'done')).toBeUndefined();
    });

    it('свой клиент из отказа через неделю — признак', async () => {
        const { bitrix } = makeBitrix(
            answer({
                [KPI_HISTORY_CMD.companyDone]: [
                    row({
                        responsible: ME,
                        date: '10.12.2026 10:00:00',
                        type: 43,
                        action: 52,
                        status: 61,
                    }),
                ],
                [KPI_HISTORY_CMD.ownRecentDone]: [
                    done(ME, '10.12.2026 10:00:00'),
                ],
            }),
        );
        const payloads = await apply(makeCtx(), bitrix);

        expect(tagsOf(payloads, 'call', 'done')).toEqual(['taken_to_work']);
    });

    it('компания в отказе по статусу карточки — признак и при своём свежем событии', async () => {
        const { bitrix } = makeBitrix(
            answer({
                [KPI_HISTORY_CMD.companyDone]: [
                    done(ME, '15.12.2026 10:00:00'),
                ],
            }),
        );
        const payloads = await apply(
            makeCtx({ company: { ID: '700', UF_CRM_WORK_STATUS: '801' } }),
            bitrix,
        );

        expect(tagsOf(payloads, 'call', 'done')).toEqual(['taken_to_work']);
    });

    it('история не прочиталась — признака нет, отчёт собирается', async () => {
        const { bitrix } = makeBitrix(new Error('timeout of 12000ms exceeded'));
        const payloads = await apply(
            makeCtx({ company: { ID: '700', UF_CRM_WORK_STATUS: '801' } }),
            bitrix,
        );

        expect(countOf(payloads, 'taken_to_work')).toBe(0);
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
        expect(countOf(payloads, 'taken_to_work')).toBe(0);
    });
});

describe('EventReportKpiHistorySignsService — «Взят в работу» на презентации', () => {
    const otherOnly = () =>
        makeBitrix(
            answer({
                [KPI_HISTORY_CMD.companyDone]: [
                    done(OTHER, '01.12.2026 10:00:00'),
                ],
            }),
        );

    it('проведённая презентация, назначен следующий шаг, клиент новый — один признак, на «Презентация состоялась»', async () => {
        const { bitrix } = otherOnly();
        const payloads = await apply(
            makeCtx({
                eventType: 'presentation',
                presentationDone: true,
                presDealId: '77',
            }),
            bitrix,
        );

        expect(tagsOf(payloads, 'presentation', 'done')).toEqual([
            'taken_to_work',
        ]);
        // Копии уникальных презентаций признак не наследуют.
        expect(countOf(payloads, 'taken_to_work')).toBe(1);
    });

    it('спонтанная презентация на звонке — один признак, на записи звонка', async () => {
        const { bitrix } = otherOnly();
        const payloads = await apply(
            makeCtx({ eventType: 'warm', presentationDone: true }),
            bitrix,
        );

        expect(tagsOf(payloads, 'call', 'done')).toEqual(['taken_to_work']);
        expect(tagsOf(payloads, 'presentation', 'done')).toBeUndefined();
        expect(countOf(payloads, 'taken_to_work')).toBe(1);
    });

    it('ХО со спонтанной презентацией — старое правило, один признак на записи ХО', async () => {
        const { bitrix } = makeBitrix();
        const payloads = await apply(
            makeCtx({ eventType: 'xo', presentationDone: true }),
            bitrix,
        );

        expect(tagsOf(payloads, 'xo', 'done')).toEqual(['taken_to_work']);
        expect(countOf(payloads, 'taken_to_work')).toBe(1);
    });
});

describe('EventReportKpiHistorySignsService — «На решение»', () => {
    const decisionPlan = (responsible: number, date: string) =>
        row({ responsible, date, type: 42, action: 51 });
    const refinePlan = (date: string, name = 'Доработка: Договор') =>
        row({ responsible: OTHER, date, type: 41, action: 51, name });

    it('первый звонок по решению по сделке — признак на плане; выборки по сделке точные', async () => {
        const { bitrix, get } = makeBitrix(answer());
        const payloads = await apply(makeCtx({ planType: 'hot' }), bitrix);

        expect(get.mock.calls.map(call => call[1].filter)).toEqual(
            expect.arrayContaining([
                {
                    '=PROPERTY_1': 'D_50',
                    '=PROPERTY_5': [51],
                    '=PROPERTY_4': [41, 42],
                },
                {
                    '=PROPERTY_1': 'D_50',
                    '=PROPERTY_2': String(ME),
                    '=PROPERTY_5': [51],
                    '=PROPERTY_4': [42],
                },
            ]),
        );
        expect(tagsOf(payloads, 'call_in_progress', 'plan')).toEqual([
            'sent_to_decision',
        ]);
    });

    it('повторный в том же заходе — без признака', async () => {
        const { bitrix } = makeBitrix(
            answer({
                [KPI_HISTORY_CMD.ownDecisionPlans]: [
                    decisionPlan(ME, '10.12.2026 10:00:00'),
                ],
            }),
        );
        const payloads = await apply(makeCtx({ planType: 'hot' }), bitrix);

        expect(tagsOf(payloads, 'call_in_progress', 'plan')).toBeUndefined();
    });

    it('после доработки снова на решение — признак', async () => {
        const { bitrix } = makeBitrix(
            answer({
                [KPI_HISTORY_CMD.dealPlans]: [
                    refinePlan('12.12.2026 10:00:00'),
                ],
                [KPI_HISTORY_CMD.ownDecisionPlans]: [
                    decisionPlan(ME, '10.12.2026 10:00:00'),
                ],
            }),
        );
        const payloads = await apply(makeCtx({ planType: 'hot' }), bitrix);

        expect(tagsOf(payloads, 'call_in_progress', 'plan')).toEqual([
            'sent_to_decision',
        ]);
    });

    it('план «Звонок» «Доработка договора» — не доработка, повтор без признака', async () => {
        const { bitrix } = makeBitrix(
            answer({
                [KPI_HISTORY_CMD.dealPlans]: [
                    refinePlan('12.12.2026 10:00:00', 'Доработка договора'),
                ],
                [KPI_HISTORY_CMD.ownDecisionPlans]: [
                    decisionPlan(ME, '10.12.2026 10:00:00'),
                ],
            }),
        );
        const payloads = await apply(makeCtx({ planType: 'hot' }), bitrix);

        expect(tagsOf(payloads, 'call_in_progress', 'plan')).toBeUndefined();
    });

    it('переданная сделка — у нового менеджера первый', async () => {
        const { bitrix } = makeBitrix(
            answer({
                [KPI_HISTORY_CMD.dealPlans]: [
                    decisionPlan(OTHER, '10.12.2026 10:00:00'),
                ],
            }),
        );
        const payloads = await apply(makeCtx({ planType: 'hot' }), bitrix);

        expect(tagsOf(payloads, 'call_in_progress', 'plan')).toEqual([
            'sent_to_decision',
        ]);
    });

    it('сделка создаётся этим отчётом — первый заход без выборок по сделке', async () => {
        const { bitrix, get } = makeBitrix(answer());
        const payloads = await apply(
            makeCtx({ planType: 'hot', baseDealId: null }),
            bitrix,
        );

        expect(get.mock.calls.map(call => call[0])).toEqual([
            KPI_HISTORY_CMD.companyDone,
            KPI_HISTORY_CMD.ownRecentDone,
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
        const { bitrix } = makeBitrix(answer());
        const payloads = await apply(makeCtx({ planType: 'warm' }), bitrix);

        expect(countOf(payloads, 'sent_to_decision')).toBe(0);
    });
});
