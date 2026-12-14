import { portalHourOf, portalHourStart } from '../../lib/day-store-clock.util';
import { callDayFilter, callFromHourFilter } from '../lib/call-window.util';

describe('окна телефонии в местном времени портала', () => {
    it('день Москвы: с секунды до полуночи и до полуночи следующего дня (UTC, без «+»)', () => {
        expect(callDayFilter('april-garant.bitrix24.ru', '2026-12-14')).toEqual(
            {
                '>CALL_START_DATE': '2026-12-13T20:59:59.000Z',
                '<CALL_START_DATE': '2026-12-14T21:00:00.000Z',
            },
        );
    });

    it('день Иркутска (+8) и Новосибирска (+7)', () => {
        expect(callDayFilter('gsirk.bitrix24.ru', '2026-12-14')).toEqual({
            '>CALL_START_DATE': '2026-12-13T15:59:59.000Z',
            '<CALL_START_DATE': '2026-12-14T16:00:00.000Z',
        });
        expect(
            callFromHourFilter('alfacentr.bitrix24.ru', '2026-12-14', 13),
        ).toEqual({ '>CALL_START_DATE': '2026-12-14T05:59:59.000Z' });
    });

    it('начало местного часа и обратно — тот же день и час', () => {
        const start = portalHourStart('gsirk.bitrix24.ru', '2026-12-01', 0);
        expect(start.toISOString()).toBe('2026-11-30T16:00:00.000Z');
        expect(portalHourOf('gsirk.bitrix24.ru', start)).toEqual({
            day: '2026-12-01',
            hour: 0,
        });
    });
});
