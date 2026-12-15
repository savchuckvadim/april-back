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
                portal: DOMAIN,
                maxTotal: 20_000,
                exactTotal: true,
                pageDelayMs: 300,
            }),
        );
        expect(typeof options?.onPage).toBe('function');
    });

    it('сегодня и дочитка — без точной сверки: недобор — предупреждение, следующий запуск лечит', async () => {
        const fetch = fetchMock();
        const reader = new DayStoreCallsReader({} as never, DOMAIN);
        await reader.readDay('2026-12-14', false);
        await reader.readFromHour('2026-12-14', 12);
        expect(fetch.mock.calls.map(call => call[4]?.exactTotal)).toEqual([
            false,
            false,
        ]);
    });

    it('закрытый день не сошёлся с total — перечитывается, вторая попытка сошлась', async () => {
        const fetch = jest
            .spyOn(voximplant, 'fetchAirtimeRows')
            .mockRejectedValueOnce(
                new voximplant.VoximplantTotalMismatchError(4, 5),
            )
            .mockResolvedValueOnce({
                rows: [],
                truncated: false,
                total: 0,
                duplicates: 0,
            });
        const reader = new DayStoreCallsReader({} as never, DOMAIN, {
            waitForLimit: true,
            recountPauseMs: 0,
        });

        await expect(reader.readDay('2026-12-10', true)).resolves.toBeDefined();
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('закрытый день не сошёлся три раза — ошибка дня', async () => {
        const fetch = jest
            .spyOn(voximplant, 'fetchAirtimeRows')
            .mockRejectedValue(
                new voximplant.VoximplantTotalMismatchError(4, 5),
            );
        const reader = new DayStoreCallsReader({} as never, DOMAIN, {
            waitForLimit: true,
            recountPauseMs: 0,
        });

        await expect(reader.readDay('2026-12-10', true)).rejects.toBeInstanceOf(
            voximplant.VoximplantTotalMismatchError,
        );
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it('другие ошибки не перечитываются', async () => {
        const fetch = jest
            .spyOn(voximplant, 'fetchAirtimeRows')
            .mockRejectedValue(new Error('обрыв'));
        await expect(
            new DayStoreCallsReader({} as never, DOMAIN, {
                waitForLimit: false,
                recountPauseMs: 0,
            }).readDay('2026-12-10', true),
        ).rejects.toThrow('обрыв');
        expect(fetch).toHaveBeenCalledTimes(1);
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
