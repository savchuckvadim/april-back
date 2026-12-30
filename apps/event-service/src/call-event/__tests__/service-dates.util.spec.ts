import { BitrixDateTime, ETimeZone } from '@lib/shared/lib/date';
import {
    isSameMonth,
    monthRange,
    toShortDateTime,
} from '../lib/service-dates.util';

const at = (iso: string, timezone = ETimeZone.EUROPE_MOSCOW): BitrixDateTime =>
    BitrixDateTime.fromInstant(new Date(iso), timezone);

describe('даты отдела сервиса', () => {
    it('короткая дата — без секунд, по времени портала', () => {
        expect(toShortDateTime(at('2026-12-28T12:04:05Z'))).toBe(
            '28.12.2026 15:04',
        );
        expect(
            toShortDateTime(
                at('2026-12-28T12:04:05Z', ETimeZone.ASIA_NOVOSIBIRSK),
            ),
        ).toBe('28.12.2026 19:04');
    });

    it('месяц — с первого числа до начала следующего', () => {
        expect(monthRange(at('2026-06-15T12:00:00Z'))).toEqual({
            from: '2026-06-01T00:00:00+03:00',
            to: '2026-07-01T00:00:00+03:00',
        });
    });

    it('последний вечер года — ещё декабрь, следующий месяц — январь', () => {
        expect(monthRange(at('2026-12-31T20:59:59Z'))).toEqual({
            from: '2026-12-01T00:00:00+03:00',
            to: '2027-01-01T00:00:00+03:00',
        });
    });

    it('месяц считается по часам портала, а не сервера', () => {
        // В Новосибирске уже 1 января, в Москве ещё 31 декабря.
        expect(
            monthRange(at('2026-12-31T18:00:00Z', ETimeZone.ASIA_NOVOSIBIRSK)),
        ).toEqual({
            from: '2027-01-01T00:00:00+07:00',
            to: '2027-02-01T00:00:00+07:00',
        });
    });

    it.each([
        ['тот же месяц', '2026-12-01T00:00:00+03:00', true],
        ['прошлый месяц', '2026-11-30T23:59:59+03:00', false],
        ['тот же месяц прошлого года', '2025-12-28T12:00:00+03:00', false],
        ['следующий месяц', '2027-01-01T00:00:00+03:00', false],
        ['поле пустое', '', false],
        ['поля нет на портале', undefined, false],
    ])('дата поля — %s', (_, value, expected) => {
        expect(isSameMonth(value, at('2026-12-28T12:04:05Z'))).toBe(expected);
    });
});
