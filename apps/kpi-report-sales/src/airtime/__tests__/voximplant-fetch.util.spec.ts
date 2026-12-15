import {
    AirtimePageDroppedError,
    buildAirtimeFilter,
    fetchAirtimeRows,
    VoximplantTotalMismatchError,
    VoximplantTotalOverLimitError,
} from '../lib/voximplant-fetch.util';
import type {
    VoximplantAirtimeRow,
    VoximplantStatisticEnvelope,
} from '../types/airtime-statistic.type';

const row = (id: number): VoximplantAirtimeRow => ({
    ID: String(id),
    CALL_ID: `call-${id}`,
    PORTAL_USER_ID: '1',
    CALL_DURATION: '10',
    CALL_TYPE: '1',
});

const loggerMock = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };

const apiMock = (responses: unknown[]) => {
    const call = jest.fn<Promise<unknown>, unknown[]>();
    responses.forEach(r => call.mockResolvedValueOnce(r));
    return { call };
};

const FILTER = buildAirtimeFilter([1], '2026-06-01', '2026-07-01');

/** Параметры вызова номер n (фильтр, сортировка, start). */
const callParams = (
    api: ReturnType<typeof apiMock>,
    n: number,
): {
    FILTER: Record<string, unknown>;
    SORT: string;
    ORDER: string;
    start: number;
} =>
    api.call.mock.calls[n][1] as {
        FILTER: Record<string, unknown>;
        SORT: string;
        ORDER: string;
        start: number;
    };

describe('buildAirtimeFilter', () => {
    it('с userIds — фильтр по сотрудникам отдела', () => {
        expect(buildAirtimeFilter([1, 2], '2026-06-01', '2026-07-01')).toEqual({
            PORTAL_USER_ID: ['1', '2'],
            '>CALL_START_DATE': '2026-06-01',
            '<CALL_START_DATE': '2026-07-01',
            '>CALL_DURATION': 0,
        });
    });

    it('без userIds — портал-wide выборка без PORTAL_USER_ID', () => {
        const filter = buildAirtimeFilter(
            undefined,
            '2026-06-01',
            '2026-07-01',
        );
        expect(filter).not.toHaveProperty('PORTAL_USER_ID');
        expect(filter['>CALL_DURATION']).toBe(0);
    });
});

describe('fetchAirtimeRows: по ключу ID', () => {
    it('страницы по ID ASC: следующая — с >ID последней строки, start всегда 0', async () => {
        const api = apiMock([
            { result: [row(5), row(7)], next: 2, total: 3 },
            { result: [row(9)], total: 1 },
        ] satisfies VoximplantStatisticEnvelope[]);

        const { rows, truncated, total } = await fetchAirtimeRows(
            api as never,
            FILTER,
            100,
            loggerMock as never,
        );

        expect(rows.map(r => r.ID)).toEqual(['5', '7', '9']);
        expect(truncated).toBe(false);
        expect(total).toBe(3);
        expect(callParams(api, 0)).toEqual(
            expect.objectContaining({
                FILTER: { ...FILTER, '>ID': 0 },
                SORT: 'ID',
                ORDER: 'ASC',
                start: 0,
            }),
        );
        expect(callParams(api, 1).FILTER['>ID']).toBe(7);
    });

    it('повторы по ID отбрасываются', async () => {
        const api = apiMock([
            { result: [row(5), row(7)], next: 2, total: 3 },
            { result: [row(7), row(9)], total: 2 },
        ]);
        const { rows, duplicates } = await fetchAirtimeRows(
            api as never,
            FILTER,
            100,
            loggerMock as never,
        );
        expect(rows.map(r => r.ID)).toEqual(['5', '7', '9']);
        expect(duplicates).toBe(1);
    });

    it('хранилище (strict): собрано меньше total первой страницы — ошибка (строки потеряны)', async () => {
        const api = apiMock([{ result: [row(5)], total: 2 }]);
        await expect(
            fetchAirtimeRows(api as never, FILTER, 100, loggerMock as never, {
                strict: true,
            }),
        ).rejects.toBeInstanceOf(VoximplantTotalMismatchError);
    });

    it('старый путь: недобор против total — предупреждение с порталом и окном, итог по прочитанному', async () => {
        loggerMock.warn.mockClear();
        const api = apiMock([{ result: [row(5)], total: 2 }]);
        const { rows, truncated } = await fetchAirtimeRows(
            api as never,
            FILTER,
            100,
            loggerMock as never,
            { portal: 'demo.bitrix24.ru' },
        );
        expect(rows).toHaveLength(1);
        expect(truncated).toBe(false);
        expect(loggerMock.warn).toHaveBeenCalledWith(
            '[demo.bitrix24.ru] voximplant.statistic.get 2026-06-01..2026-07-01: ' +
                'собрано 1 строк, а Битрикс насчитал 2 — итог по прочитанному (как раньше)',
        );
    });

    it('больше total — ошибка только у закрытого окна (exactTotal); у открытого — новые звонки, не ошибка', async () => {
        const pages = () => [
            { result: [row(5), row(6)], next: 2, total: 2 },
            { result: [row(8)], total: 1 },
        ];
        await expect(
            fetchAirtimeRows(
                apiMock(pages()) as never,
                FILTER,
                100,
                loggerMock as never,
                {
                    exactTotal: true,
                },
            ),
        ).rejects.toBeInstanceOf(VoximplantTotalMismatchError);
        const open = await fetchAirtimeRows(
            apiMock(pages()) as never,
            FILTER,
            100,
            loggerMock as never,
        );
        expect(open.rows).toHaveLength(3);
    });

    it('total первой страницы больше предела — ошибка сразу, без выкачки', async () => {
        const api = apiMock([{ result: [row(1)], next: 1, total: 30_000 }]);
        await expect(
            fetchAirtimeRows(
                api as never,
                FILTER,
                100_000,
                loggerMock as never,
                {
                    maxTotal: 20_000,
                },
            ),
        ).rejects.toBeInstanceOf(VoximplantTotalOverLimitError);
        expect(api.call).toHaveBeenCalledTimes(1);
    });

    it('проверка каждой страницы (лимит времени метода) — бросает и останавливает', async () => {
        const api = apiMock([
            { result: [row(1)], next: 1, total: 2, time: { operating: 400 } },
        ]);
        const onPage = jest.fn(() => {
            throw new Error('повторить позже');
        });
        await expect(
            fetchAirtimeRows(api as never, FILTER, 100, loggerMock as never, {
                onPage,
            }),
        ).rejects.toThrow('повторить позже');
        expect(onPage).toHaveBeenCalledWith(
            expect.objectContaining({ time: { operating: 400 } }),
        );
    });

    it('останавливается по лимиту строк и помечает truncated', async () => {
        const api = apiMock([
            { result: [row(1), row(2)], next: 2, total: 4 },
            { result: [row(3), row(4)], next: 2, total: 2 },
        ]);
        const { rows, truncated } = await fetchAirtimeRows(
            api as never,
            FILTER,
            3,
            loggerMock as never,
        );
        expect(rows).toHaveLength(4); // страница дочитывается целиком
        expect(truncated).toBe(true);
        expect(api.call).toHaveBeenCalledTimes(2);
    });

    it('конверт без поля result (дроп лимитера) или null → AirtimePageDroppedError', async () => {
        await expect(
            fetchAirtimeRows(
                apiMock([{ result: [row(1)], next: 1, total: 2 }, {}]) as never,
                FILTER,
                100,
                loggerMock as never,
            ),
        ).rejects.toBeInstanceOf(AirtimePageDroppedError);
        await expect(
            fetchAirtimeRows(
                apiMock([null]) as never,
                FILTER,
                100,
                loggerMock as never,
            ),
        ).rejects.toBeInstanceOf(AirtimePageDroppedError);
    });

    it('хранилище (strict): страница без растущего ID — ошибка, а не вечный цикл', async () => {
        const api = apiMock([
            { result: [{ CALL_ID: 'x' }], next: 1, total: 5 },
        ]);
        await expect(
            fetchAirtimeRows(api as never, FILTER, 100, loggerMock as never, {
                strict: true,
            }),
        ).rejects.toBeInstanceOf(AirtimePageDroppedError);
    });

    it('старый путь: нет растущего ID — предупреждение и дальше чтение со сдвигом, как раньше', async () => {
        loggerMock.warn.mockClear();
        const api = apiMock([
            { result: [{ CALL_ID: 'x' }], next: 1, total: 3 },
            { result: [{ CALL_ID: 'y' }], next: 2, total: 3 },
            { result: [{ CALL_ID: 'x' }, { CALL_ID: 'z' }], total: 3 },
        ]);
        const { rows, duplicates } = await fetchAirtimeRows(
            api as never,
            FILTER,
            100,
            loggerMock as never,
        );
        expect(rows.map(r => r.CALL_ID)).toEqual(['x', 'y', 'z']);
        expect(duplicates).toBe(1);
        expect(
            api.call.mock.calls.map((_, n) => callParams(api, n).start),
        ).toEqual([0, 1, 2]);
        expect(callParams(api, 2).FILTER['>ID']).toBe(0);
        expect(loggerMock.warn).toHaveBeenCalledTimes(1);
        expect(loggerMock.warn).toHaveBeenCalledWith(
            expect.stringContaining('нет растущего ID'),
        );
    });

    it('легитимный пустой ответ { result: [] } — не ошибка', async () => {
        const api = apiMock([{ result: [], total: 0 }]);
        const { rows, truncated } = await fetchAirtimeRows(
            api as never,
            FILTER,
            100,
            loggerMock as never,
        );
        expect(rows).toEqual([]);
        expect(truncated).toBe(false);
    });
});
