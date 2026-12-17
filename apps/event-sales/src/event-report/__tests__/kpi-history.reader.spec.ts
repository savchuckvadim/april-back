import {
    KPI_HISTORY_CMD,
    KpiHistoryReader,
} from '../services/kpi-list/history/kpi-history.reader';

/**
 * История клиента в «ОП KPI» для автоматических признаков: обе привязки
 * одной пачкой на инстансе отчёта, новые записи первыми, только нужные
 * поля; сбой — история null, отчёт не падает.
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

const LIST = {
    group: 'sales',
    type: 'kpi',
    bitrixId: 77,
    bitrixfields: [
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
    ],
};

const makePortal = (list: object | null = LIST) => ({
    getTimezone: () => 'Europe/Moscow',
    getListByCode: () => list ?? undefined,
    getIdByCodeFieldList: (
        target: typeof LIST,
        code: string,
    ): object | undefined =>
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
    return {
        get,
        bitrix: {
            batch: { listItem: { get } },
            api: { callBatchWithConcurrency: jest.fn(send) },
        },
    };
};

describe('KpiHistoryReader', () => {
    it('обе привязки — одной пачкой, новые первыми, только нужные поля', async () => {
        const { bitrix, get } = makeBitrix(() =>
            Promise.resolve([
                {
                    result: {
                        [KPI_HISTORY_CMD.company]: [ROW],
                        [KPI_HISTORY_CMD.deal]: [],
                    },
                },
            ]),
        );
        const history = await new KpiHistoryReader(
            bitrix as never,
            makePortal() as never,
        ).read({ companyId: 5, dealId: 7 });

        expect(get).toHaveBeenCalledTimes(2);
        expect(get).toHaveBeenCalledWith(KPI_HISTORY_CMD.company, {
            IBLOCK_ID: '77',
            filter: { '=PROPERTY_1': 'CO_5' },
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
        expect(get.mock.calls[1]?.[1]).toMatchObject({
            filter: { '=PROPERTY_1': 'D_7' },
        });
        expect(bitrix.api.callBatchWithConcurrency).toHaveBeenCalledTimes(1);
        expect(history.deal).toEqual([]);
        expect(history.company).toEqual([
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

    it('нечего читать — ни одного запроса', async () => {
        const { bitrix, get } = makeBitrix(() => Promise.resolve([]));
        const history = await new KpiHistoryReader(
            bitrix as never,
            makePortal() as never,
        ).read({ companyId: null, dealId: null });

        expect(get).not.toHaveBeenCalled();
        expect(history).toEqual({ company: null, deal: null });
    });

    it('пачка не прошла — обе истории null, исключения нет', async () => {
        const { bitrix } = makeBitrix(() =>
            Promise.reject(new Error('Батч-чанк не выполнен')),
        );
        const history = await new KpiHistoryReader(
            bitrix as never,
            makePortal() as never,
        ).read({ companyId: 5, dealId: 7 });

        expect(history).toEqual({ company: null, deal: null });
    });

    it('команда без ответа — её история null, соседняя прочитана', async () => {
        const { bitrix } = makeBitrix(() =>
            Promise.resolve([
                {
                    result: { [KPI_HISTORY_CMD.deal]: [] },
                    result_error: {
                        [KPI_HISTORY_CMD.company]: { error: 'ACCESS_DENIED' },
                    },
                },
            ]),
        );
        const history = await new KpiHistoryReader(
            bitrix as never,
            makePortal() as never,
        ).read({ companyId: 5, dealId: 7 });

        expect(history).toEqual({ company: null, deal: [] });
    });

    it('в слепке нет списка KPI — истории нет, запросов нет', async () => {
        const { bitrix, get } = makeBitrix(() => Promise.resolve([]));
        const history = await new KpiHistoryReader(
            bitrix as never,
            makePortal(null) as never,
        ).read({ companyId: 5, dealId: null });

        expect(get).not.toHaveBeenCalled();
        expect(history).toEqual({ company: null, deal: null });
    });
});
