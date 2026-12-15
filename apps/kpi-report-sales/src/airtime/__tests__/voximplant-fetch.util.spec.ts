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

describe('fetchAirtimeRows: по дате начала со сдвигом (как раньше)', () => {
    it('страницы — SORT CALL_START_DATE ASC и start из next; фильтр без >ID', async () => {
        const api = apiMock([
            { result: [row(5), row(7)], next: 2, total: 3 },
            { result: [row(9)], total: 3 },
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
        expect(callParams(api, 0)).toEqual({
            FILTER,
            SORT: 'CALL_START_DATE',
            ORDER: 'ASC',
            start: 0,
        });
        expect(callParams(api, 1).start).toBe(2);
        expect(callParams(api, 1).FILTER).not.toHaveProperty('>ID');
    });

    it('повтор по ID на стыке страниц (сдвиг из-за нового звонка) считается один раз', async () => {
        const api = apiMock([
            { result: [row(5), row(7)], next: 2, total: 3 },
            { result: [row(7), row(9)], total: 4 },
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

    it('закрытое окно (exactTotal): уникальных строк не столько, сколько total, — ошибка', async () => {
        const short = apiMock([{ result: [row(5)], total: 2 }]);
        await expect(
            fetchAirtimeRows(short as never, FILTER, 100, loggerMock as never, {
                exactTotal: true,
            }),
        ).rejects.toBeInstanceOf(VoximplantTotalMismatchError);

        const withRepeat = apiMock([
            { result: [row(5), row(6)], next: 2, total: 3 },
            { result: [row(6)], total: 3 },
        ]);
        await expect(
            fetchAirtimeRows(
                withRepeat as never,
                FILTER,
                100,
                loggerMock as never,
                { exactTotal: true },
            ),
        ).rejects.toBeInstanceOf(VoximplantTotalMismatchError);

        const extra = apiMock([{ result: [row(5), row(6)], total: 1 }]);
        await expect(
            fetchAirtimeRows(extra as never, FILTER, 100, loggerMock as never, {
                exactTotal: true,
            }),
        ).rejects.toBeInstanceOf(VoximplantTotalMismatchError);
    });

    it('идущее окно: строк больше total (новые звонки) — не ошибка и не предупреждение', async () => {
        loggerMock.warn.mockClear();
        const open = await fetchAirtimeRows(
            apiMock([
                { result: [row(5), row(6)], next: 2, total: 2 },
                { result: [row(8)], total: 3 },
            ]) as never,
            FILTER,
            100,
            loggerMock as never,
        );
        expect(open.rows).toHaveLength(3);
        expect(loggerMock.warn).not.toHaveBeenCalled();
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
            { result: [row(3), row(4)], next: 4, total: 4 },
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
