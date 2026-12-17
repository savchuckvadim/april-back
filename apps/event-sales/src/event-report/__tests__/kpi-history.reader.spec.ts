import {
    CALL_CLASS,
    getCallContext,
    runWithCallContext,
    type CallContext,
} from '@lib/core/call-context';
import { KpiHistoryListFields } from '../services/kpi-list/history/kpi-history-list.fields';
import {
    KPI_HISTORY_CMD,
    KPI_HISTORY_OPERATION,
    KPI_HISTORY_TIMEOUT_MS,
    KpiHistoryReader,
} from '../services/kpi-list/history/kpi-history.reader';

/**
 * История клиента в «ОП KPI» для автоматических признаков: точные выборки
 * одной пачкой на инстансе отчёта, новые первыми, только нужные поля, со
 * своим таймаутом и без повторов; сбой — история null, отчёт не падает.
 */
const field = (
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
    field('crm', 'PROPERTY_1'),
    field('responsible', 'PROPERTY_2'),
    field('event_date', 'PROPERTY_3'),
    field('event_type', 'PROPERTY_4', [
        { code: 'call', bitrixId: 41 },
        { code: 'sales_kpi_call_in_progress', bitrixId: 42 },
    ]),
    field('event_action', 'PROPERTY_5', [
        { code: 'plan', bitrixId: 51 },
        { code: 'done', bitrixId: 52 },
    ]),
    field('op_work_status', 'PROPERTY_6', [
        { code: 'op_status_fail', bitrixId: 61 },
    ]),
    field('tags', 'PROPERTY_7'),
];

const listOf = (fields = FIELDS) => ({
    group: 'sales',
    type: 'kpi',
    bitrixId: 77,
    bitrixfields: fields,
});

type TestList = ReturnType<typeof listOf>;

const makePortal = (list: TestList | null = listOf()) => ({
    getTimezone: () => 'Europe/Moscow',
    getListByCode: () => list ?? undefined,
    getIdByCodeFieldList: (target: TestList, code: string) =>
        target.bitrixfields.find(
            entry => entry.code === `${target.group}_${target.type}_${code}`,
        ),
});

const ROW = {
    ID: '900',
    NAME: 'Доработка: Договор',
    PROPERTY_2: { '1': '15' },
    PROPERTY_3: { '1': '10.12.2026 12:00:00' },
    PROPERTY_4: { '1': '42' },
    PROPERTY_5: { '1': '51' },
    PROPERTY_6: { '1': '61' },
};

const makeBitrix = (send: () => Promise<unknown>) => {
    const get = jest.fn<void, [string, Record<string, unknown>]>();
    const contexts: CallContext[] = [];
    return {
        get,
        contexts,
        bitrix: {
            batch: { listItem: { get } },
            api: {
                callBatchWithConcurrency: jest.fn(() => {
                    contexts.push(getCallContext());
                    return send();
                }),
            },
        },
    };
};

const REQUEST = {
    companyId: 5,
    dealId: 7,
    managerId: 15,
    ownSinceDay: '2026-09-17',
};

const read = (bitrix: object, portal = makePortal()) => {
    const fields = KpiHistoryListFields.from(portal as never);
    if (!fields) throw new Error('нет полей');
    return new KpiHistoryReader(bitrix as never, portal as never).read(
        REQUEST,
        fields,
    );
};

describe('KpiHistoryReader', () => {
    it('четыре точные выборки одной пачкой: новые первыми, только нужные поля', async () => {
        const { bitrix, get } = makeBitrix(() =>
            Promise.resolve([
                {
                    result: {
                        [KPI_HISTORY_CMD.companyDone]: [],
                        [KPI_HISTORY_CMD.ownRecentDone]: [],
                        [KPI_HISTORY_CMD.dealPlans]: [ROW],
                        [KPI_HISTORY_CMD.ownDecisionPlans]: [],
                    },
                },
            ]),
        );
        const history = await read(bitrix);

        const filters = Object.fromEntries(
            get.mock.calls.map(([key, params]) => [key, params.filter]),
        );
        expect(filters).toEqual({
            [KPI_HISTORY_CMD.companyDone]: {
                '=PROPERTY_1': 'CO_5',
                '=PROPERTY_5': [52],
            },
            [KPI_HISTORY_CMD.ownRecentDone]: {
                '=PROPERTY_1': 'CO_5',
                '=PROPERTY_2': '15',
                '>PROPERTY_3': '2026-09-17',
                '=PROPERTY_5': [52],
            },
            [KPI_HISTORY_CMD.dealPlans]: {
                '=PROPERTY_1': 'D_7',
                '=PROPERTY_5': [51],
                '=PROPERTY_4': [41, 42],
            },
            [KPI_HISTORY_CMD.ownDecisionPlans]: {
                '=PROPERTY_1': 'D_7',
                '=PROPERTY_2': '15',
                '=PROPERTY_5': [51],
                '=PROPERTY_4': [42],
            },
        });
        expect(get.mock.calls[0]?.[1]).toMatchObject({
            IBLOCK_ID: '77',
            select: [
                'ID',
                'NAME',
                'PROPERTY_2',
                'PROPERTY_3',
                'PROPERTY_4',
                'PROPERTY_5',
                'PROPERTY_6',
            ],
            ELEMENT_ORDER: { ID: 'DESC' },
        });
        expect(bitrix.api.callBatchWithConcurrency).toHaveBeenCalledTimes(1);
        expect(history.dealPlans).toEqual([
            {
                id: 900,
                responsibleId: 15,
                at: Date.UTC(2026, 11, 10, 9),
                eventType: 'call_in_progress',
                action: 'plan',
                workStatus: 'op_status_fail',
                title: 'Доработка: Договор',
            },
        ]);
    });

    it('пачка уходит со своим коротким таймаутом и без повторов, класс вызова прежний', async () => {
        const { bitrix, contexts } = makeBitrix(() => Promise.resolve([]));
        await read(bitrix);

        expect(contexts[0]).toMatchObject({
            operation: KPI_HISTORY_OPERATION,
            requestTimeoutMs: KPI_HISTORY_TIMEOUT_MS,
            requestRetries: 0,
        });
        expect(KPI_HISTORY_TIMEOUT_MS).toBe(12_000);
        // Вне чтения контекст прежний (без своего таймаута).
        expect(getCallContext().requestRetries).toBeUndefined();
    });

    it('контекст работы отчёта после чтения прежний: класс, подпись, без своих таймаута и повторов', async () => {
        const { bitrix, contexts } = makeBitrix(() => Promise.resolve([]));
        const outer: CallContext = {
            callClass: CALL_CLASS.interactive,
            source: 'queue:event-sales-flow',
            operation: 'Отчёт «Звонки»',
        };

        const after = await runWithCallContext(outer, async () => {
            await read(bitrix);
            return getCallContext();
        });

        expect(contexts[0]).toMatchObject({
            callClass: CALL_CLASS.interactive,
            source: 'queue:event-sales-flow',
        });
        expect(after).toBe(outer);
        expect(after.requestRetries).toBeUndefined();
        expect(after.requestTimeoutMs).toBeUndefined();
        expect(after.operation).toBe('Отчёт «Звонки»');
    });

    it('без своих записей за N дней (N = 0) и без сделки — только записи компании', async () => {
        const { bitrix, get } = makeBitrix(() =>
            Promise.resolve([
                { result: { [KPI_HISTORY_CMD.companyDone]: [] } },
            ]),
        );
        const portal = makePortal();
        const fields = KpiHistoryListFields.from(portal as never);
        const history = await new KpiHistoryReader(
            bitrix as never,
            portal as never,
        ).read(
            { companyId: 5, dealId: null, managerId: 15, ownSinceDay: null },
            fields as KpiHistoryListFields,
        );

        expect(get.mock.calls.map(call => call[0])).toEqual([
            KPI_HISTORY_CMD.companyDone,
        ]);
        expect(history).toEqual({
            companyDone: [],
            ownRecentDone: null,
            dealPlans: null,
            ownDecisionPlans: null,
        });
    });

    it('пачка не прошла — вся история null, исключения нет', async () => {
        const { bitrix } = makeBitrix(() =>
            Promise.reject(new Error('timeout of 12000ms exceeded')),
        );

        expect(await read(bitrix)).toEqual({
            companyDone: null,
            ownRecentDone: null,
            dealPlans: null,
            ownDecisionPlans: null,
        });
    });

    it('команда без ответа — её выборка null, соседние прочитаны', async () => {
        const { bitrix } = makeBitrix(() =>
            Promise.resolve([
                {
                    result: {
                        [KPI_HISTORY_CMD.companyDone]: [],
                        [KPI_HISTORY_CMD.dealPlans]: [],
                        [KPI_HISTORY_CMD.ownDecisionPlans]: [],
                    },
                    result_error: {
                        [KPI_HISTORY_CMD.ownRecentDone]: {
                            error: 'ACCESS_DENIED',
                        },
                    },
                },
            ]),
        );

        expect(await read(bitrix)).toEqual({
            companyDone: [],
            ownRecentDone: null,
            dealPlans: [],
            ownDecisionPlans: [],
        });
    });

    it('слепок без нужного поля или пункта — полей истории нет, недостающее названо', () => {
        const withoutItem = FIELDS.map(item =>
            item.code === 'sales_kpi_event_action'
                ? {
                      ...item,
                      items: item.items.filter(entry => entry.code !== 'done'),
                  }
                : item,
        );
        expect(
            KpiHistoryListFields.inspect(
                makePortal(listOf(withoutItem)) as never,
            ),
        ).toEqual({ fields: null, missing: ['пункт done'] });
        expect(
            KpiHistoryListFields.inspect(
                makePortal(
                    listOf(
                        FIELDS.filter(
                            item => item.code !== 'sales_kpi_responsible',
                        ),
                    ),
                ) as never,
            ).missing,
        ).toEqual(['поле responsible']);
    });

    it('в списке KPI нет поля «Признаки события» или привязки — полей истории нет', () => {
        expect(
            KpiHistoryListFields.from(
                makePortal(
                    listOf(
                        FIELDS.filter(item => item.code !== 'sales_kpi_tags'),
                    ),
                ) as never,
            ),
        ).toBeNull();
        expect(
            KpiHistoryListFields.from(
                makePortal(
                    listOf(
                        FIELDS.filter(item => item.code !== 'sales_kpi_crm'),
                    ),
                ) as never,
            ),
        ).toBeNull();
        expect(KpiHistoryListFields.from(makePortal(null) as never)).toBeNull();
    });
});
