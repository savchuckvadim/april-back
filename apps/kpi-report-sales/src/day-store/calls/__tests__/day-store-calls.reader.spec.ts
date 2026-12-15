import * as voximplant from '../../../airtime/lib/voximplant-fetch.util';
import {
    DayStoreCallsReader,
    DayStoreCallsTruncatedError,
} from '../use-cases/day-store-calls.reader';

const DOMAIN = 'april-garant.bitrix24.ru';

const fetchMock = (truncated = false) =>
    jest.spyOn(voximplant, 'fetchAirtimeRows').mockResolvedValue({
        rows: [],
        truncated,
        total: 0,
        duplicates: 0,
    });

afterEach(() => jest.restoreAllMocks());

describe('DayStoreCallsReader', () => {
    it('прошлый день — строгая сверка с total, предел total, пауза между страницами, проверка лимита', async () => {
        const fetch = fetchMock();
        await new DayStoreCallsReader({} as never, DOMAIN).readDay(
            '2026-12-10',
            true,
        );
        const options = fetch.mock.calls[0][4];
        expect(options).toEqual(
            expect.objectContaining({
                strict: true,
                maxTotal: 20_000,
                exactTotal: true,
                pageDelayMs: 300,
            }),
        );
        expect(typeof options?.onPage).toBe('function');
    });

    it('сегодня и дочитка — сверка «не меньше total» (новые звонки допустимы)', async () => {
        const fetch = fetchMock();
        const reader = new DayStoreCallsReader({} as never, DOMAIN);
        await reader.readDay('2026-12-14', false);
        await reader.readFromHour('2026-12-14', 12);
        expect(fetch.mock.calls.map(call => call[4]?.exactTotal)).toEqual([
            false,
            false,
        ]);
        // Недобор и ответ без растущего ID — ошибки и для идущего дня.
        expect(fetch.mock.calls.map(call => call[4]?.strict)).toEqual([
            true,
            true,
        ]);
    });

    it('обрезанная выгрузка — ошибка, ничего не пишется', async () => {
        fetchMock(true);
        await expect(
            new DayStoreCallsReader({} as never, DOMAIN).readDay(
                '2026-12-10',
                true,
            ),
        ).rejects.toBeInstanceOf(DayStoreCallsTruncatedError);
    });
});
