import type { Logger } from '@nestjs/common';
import type { BitrixBaseApi } from '@lib/bitrix';
import type {
    VoximplantAirtimeRow,
    VoximplantStatisticEnvelope,
} from '../../airtime/types/airtime-statistic.type';
import type { DigestListFields } from '../lib/digest-list-fields.util';
import { DigestPartitionsBuilder } from '../use-cases/digest-partitions.builder';

/**
 * Звонки дня дайджеста читаются общим `fetchAirtimeRows` — по дате начала
 * со сдвигом, как раньше; повторы по ID отбрасываются.
 * Регрессия старого пути: на тех же данных цифры партиции не зависят от
 * размера страницы, повтор строки между страницами не удваивает счёт,
 * недобор против total — предупреждение в журнал и итог по прочитанному
 * (как раньше; ошибка недобора — только у хранилища).
 */

const DATE = '2026-12-14';

const ROWS: VoximplantAirtimeRow[] = [
    {
        ID: 11,
        CALL_ID: 'a',
        PORTAL_USER_ID: '42',
        CALL_DURATION: '45',
        CALL_TYPE: '1',
        CALL_START_DATE: `${DATE}T09:10:00+03:00`,
    },
    {
        ID: 12,
        CALL_ID: 'b',
        PORTAL_USER_ID: 42,
        CALL_DURATION: 200,
        CALL_TYPE: 2,
        CALL_START_DATE: `${DATE}T09:50:00+03:00`,
    },
    {
        ID: 15,
        CALL_ID: 'c',
        PORTAL_USER_ID: '7',
        CALL_DURATION: '700',
        CALL_TYPE: '3',
        CALL_START_DATE: `${DATE}T11:00:00+03:00`,
    },
    {
        ID: 18,
        CALL_ID: 'd',
        PORTAL_USER_ID: '42',
        CALL_DURATION: '20',
        CALL_TYPE: '4',
        CALL_START_DATE: `${DATE}T15:00:00+03:00`,
    },
    {
        ID: 21,
        CALL_ID: 'e',
        PORTAL_USER_ID: '7',
        CALL_DURATION: '90',
        CALL_TYPE: '1',
        CALL_START_DATE: `${DATE}T16:30:00+03:00`,
    },
];

interface PagingMock {
    pageSize: number;
    /** Подмешать в каждую следующую страницу последнюю строку предыдущей. */
    repeatLast?: boolean;
    /** Сколько строк заявить в total (по умолчанию — честно). */
    total?: number;
}

interface StatisticParams {
    FILTER: Record<string, unknown>;
    SORT: string;
    ORDER: string;
    start: number;
}

/** Битрикс со сдвигом: строки по дате начала, страница — от `start`. */
const apiOver = (rows: readonly VoximplantAirtimeRow[], mock: PagingMock) => {
    const call = jest.fn(
        (
            _method: string,
            params: StatisticParams,
        ): Promise<VoximplantStatisticEnvelope> => {
            const { start } = params;
            const page = rows.slice(start, start + mock.pageSize);
            // Сдвиг из-за нового звонка: последняя строка прошлой страницы
            // приходит ещё раз.
            const repeated =
                mock.repeatLast && start > 0 ? [rows[start - 1]] : [];
            const next = start + mock.pageSize;
            return Promise.resolve({
                result: [...repeated, ...page],
                total: mock.total ?? rows.length,
                ...(next < rows.length ? { next } : {}),
            });
        },
    );
    return { call };
};

const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };

const builderOver = (api: ReturnType<typeof apiOver>) =>
    new DigestPartitionsBuilder(
        api as unknown as BitrixBaseApi,
        {} as DigestListFields,
        'demo.bitrix24.ru',
        logger as unknown as Logger,
    );

describe('DigestPartitionsBuilder.buildCalls — чтение звонков по страницам', () => {
    it('одна страница и пять страниц по одной строке дают одни и те же цифры', async () => {
        const single = await builderOver(
            apiOver(ROWS, { pageSize: 50 }),
        ).buildCalls(DATE);
        const pagedApi = apiOver(ROWS, { pageSize: 1 });
        const paged = await builderOver(pagedApi).buildCalls(DATE);

        expect(paged.byUser).toEqual(single.byUser);
        expect(paged.rowsFetched).toBe(5);
        expect(paged.truncated).toBe(false);
        expect(single.byUser['42'].callsCount).toBe(3);
        expect(single.byUser['42'].airtimeSeconds).toBe(265);
        expect(single.byUser['7'].callsCount).toBe(2);
        expect(single.byUser['7'].airtimeSeconds).toBe(790);
        // Прежний запрос дайджеста: фильтр, сортировка по дате, сдвиг.
        expect(pagedApi.call.mock.calls[0][1]).toEqual({
            FILTER: {
                '>CALL_START_DATE': DATE,
                '<CALL_START_DATE': '2026-12-15',
                '>CALL_DURATION': 0,
            },
            SORT: 'CALL_START_DATE',
            ORDER: 'ASC',
            start: 0,
        });
        expect(pagedApi.call.mock.calls.map(([, p]) => p.start)).toEqual([
            0, 1, 2, 3, 4,
        ]);
    });

    it('повтор строки между страницами считается один раз', async () => {
        const single = await builderOver(
            apiOver(ROWS, { pageSize: 50 }),
        ).buildCalls(DATE);
        const withRepeats = await builderOver(
            apiOver(ROWS, { pageSize: 2, repeatLast: true }),
        ).buildCalls(DATE);

        expect(withRepeats.byUser).toEqual(single.byUser);
        expect(withRepeats.rowsFetched).toBe(5);
    });

    it('собрано меньше, чем Битрикс насчитал, — предупреждение и итог по прочитанному, как раньше', async () => {
        logger.warn.mockClear();
        const single = await builderOver(
            apiOver(ROWS, { pageSize: 50 }),
        ).buildCalls(DATE);
        const short = await builderOver(
            apiOver(ROWS, { pageSize: 2, total: 7 }),
        ).buildCalls(DATE);

        expect(short.byUser).toEqual(single.byUser);
        expect(short.rowsFetched).toBe(5);
        expect(logger.warn).toHaveBeenCalledWith(
            '[demo.bitrix24.ru] voximplant.statistic.get 2026-12-14..2026-12-15: ' +
                'собрано 5 строк, а Битрикс насчитал 7 — итог по прочитанному (как раньше)',
        );
    });

    it('новые звонки сверх total (идущий день) — не ошибка', async () => {
        const partition = await builderOver(
            apiOver(ROWS, { pageSize: 50, total: 3 }),
        ).buildCalls(DATE);

        expect(partition.rowsFetched).toBe(5);
    });
});
