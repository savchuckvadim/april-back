import { Logger } from '@nestjs/common';
import type { BitrixService } from '@lib/bitrix';
import { VoximplantCallsService } from '../services/voximplant-calls.service';

/**
 * Запрос звонков телефонии: нижняя граница окна есть всегда, верхняя — только
 * у догона за период. Обход по расписанию верхней границы не передаёт, и его
 * запрос остаётся прежним.
 */
const make = () => {
    const call = jest.fn().mockResolvedValue({ result: [], total: 0 });
    const service = new VoximplantCallsService({
        api: { call },
    } as unknown as BitrixService);
    return { service, call };
};

const filterOf = (call: jest.Mock): Record<string, unknown> =>
    (
        (call.mock.calls as unknown[][])[0][1] as {
            FILTER: Record<string, unknown>;
        }
    ).FILTER;

describe('VoximplantCallsService.findRecentCalls: окно по датам', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('без untilIso в фильтре только нижняя граница — запрос прежний', async () => {
        const { service, call } = make();
        await service.findRecentCalls({
            sinceIso: '2026-11-01T20:59:59.000Z',
            minDurationSec: 69,
        });
        expect(call).toHaveBeenCalledWith(
            'voximplant.statistic.get',
            expect.objectContaining({
                FILTER: {
                    '>=CALL_DURATION': 69,
                    '>CALL_START_DATE': '2026-11-01T20:59:59.000Z',
                },
                SORT: 'CALL_START_DATE',
                ORDER: 'ASC',
            }),
        );
        expect(filterOf(call)).not.toHaveProperty('<CALL_START_DATE');
    });

    it('с untilIso в фильтр добавляется «раньше» (<CALL_START_DATE) — граница не включается', async () => {
        const { service, call } = make();
        await service.findRecentCalls({
            sinceIso: '2026-11-01T20:59:59.000Z',
            untilIso: '2026-11-27T21:00:00.000Z',
            minDurationSec: 69,
        });
        expect(filterOf(call)).toEqual({
            '>=CALL_DURATION': 69,
            '>CALL_START_DATE': '2026-11-01T20:59:59.000Z',
            '<CALL_START_DATE': '2026-11-27T21:00:00.000Z',
        });
    });

    it('сотрудники по-прежнему уходят массивом строк в тот же фильтр', async () => {
        const { service, call } = make();
        await service.findRecentCalls({
            sinceIso: '2026-11-01T20:59:59.000Z',
            untilIso: '2026-11-27T21:00:00.000Z',
            minDurationSec: 69,
            userIds: [39, 323],
        });
        expect(filterOf(call)).toMatchObject({
            PORTAL_USER_ID: ['39', '323'],
            '<CALL_START_DATE': '2026-11-27T21:00:00.000Z',
        });
    });
});
