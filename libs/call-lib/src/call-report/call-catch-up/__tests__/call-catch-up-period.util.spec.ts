import {
    catchUpWindowOf,
    earliestCatchUpDate,
    moscowToday,
    shiftDate,
    validateCatchUpPeriod,
} from '../call-catch-up-period.util';

/** «Сейчас» для тестов: 29.11.2026 12:00 по Москве (09:00 UTC). */
const NOW = new Date('2026-11-29T09:00:00.000Z');

describe('даты периода догона (по Москве)', () => {
    it('сегодня по Москве: после полуночи по Москве — уже новые сутки', () => {
        expect(moscowToday(NOW)).toBe('2026-11-29');
        expect(moscowToday(new Date('2026-11-29T21:30:00.000Z'))).toBe(
            '2026-11-30',
        );
        expect(moscowToday(new Date('2026-11-29T20:59:59.000Z'))).toBe(
            '2026-11-29',
        );
    });

    it('сдвиг даты: через границу месяца и года, назад и вперёд', () => {
        expect(shiftDate('2026-11-30', 1)).toBe('2026-12-01');
        expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
        expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28');
        expect(shiftDate('2026-11-29', 0)).toBe('2026-11-29');
    });

    it('самая ранняя дата — 62 суток назад', () => {
        expect(earliestCatchUpDate(NOW)).toBe('2026-09-28');
    });
});

describe('validateCatchUpPeriod', () => {
    const check = (dateFrom: string, dateTo: string) =>
        validateCatchUpPeriod({ dateFrom, dateTo }, NOW);

    it('обычный период внутри 62 суток — годится', () => {
        expect(check('2026-11-02', '2026-11-27')).toBeNull();
        expect(check('2026-11-29', '2026-11-29')).toBeNull();
    });

    it('ровно 62 суток назад — годится, на день глубже — отказ', () => {
        expect(check('2026-09-28', '2026-11-29')).toBeNull();
        expect(check('2026-09-27', '2026-11-29')).toBe(
            'Период можно брать не дальше 62 суток назад: начало не раньше 2026-09-28.',
        );
    });

    it('конец в будущем — отказ', () => {
        expect(check('2026-11-28', '2026-11-30')).toBe(
            'Конец периода не может быть в будущем.',
        );
    });

    it('начало позже конца — отказ', () => {
        expect(check('2026-11-20', '2026-11-10')).toBe(
            'Начало периода не может быть позже его конца.',
        );
    });

    it('не дата и несуществующая дата — отказ с подсказкой формата', () => {
        const format =
            'Даты нужно указывать в виде ГГГГ-ММ-ДД, например 2026-11-01.';
        expect(check('вчера', '2026-11-10')).toBe(format);
        expect(check('2026-11-10', '10.11.2026')).toBe(format);
        expect(check('2026-02-31', '2026-11-10')).toBe(format);
        expect(check('2026-13-01', '2026-11-10')).toBe(format);
    });
});

describe('catchUpWindowOf', () => {
    it('начало — на секунду раньше полуночи по Москве, конец — полночь следующих суток', () => {
        expect(
            catchUpWindowOf({ dateFrom: '2026-11-02', dateTo: '2026-11-27' }),
        ).toEqual({
            sinceIso: '2026-11-01T20:59:59.000Z',
            untilIso: '2026-11-27T21:00:00.000Z',
        });
    });

    it('один день — окно на сутки по Москве', () => {
        const { sinceIso, untilIso } = catchUpWindowOf({
            dateFrom: '2026-11-29',
            dateTo: '2026-11-29',
        });
        expect(Date.parse(untilIso) - Date.parse(sinceIso)).toBe(
            24 * 3600 * 1000 + 1000,
        );
    });
});
