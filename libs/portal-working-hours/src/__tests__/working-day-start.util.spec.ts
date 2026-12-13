import { ETimeZone } from '@lib/shared/lib/date';
import { workingDayStart } from '../working-day-start.util';
import { fallbackWorkingHours } from '../working-hours.model';

/**
 * Начало рабочего дня даты по графику портала — граница «С утра» дайджеста
 * (T0): тот же час, по которому ночной заявке ставится срок.
 */
describe('workingDayStart', () => {
    it('9:00 по Москве — 06:00 UTC того же дня', () => {
        expect(
            workingDayStart(
                { startHour: 9 },
                '2026-12-11',
                ETimeZone.EUROPE_MOSCOW,
            ).toISOString(),
        ).toBe('2026-12-11T06:00:00.000Z');
    });

    it('дробный час графика: 8.5 → 8:30', () => {
        expect(
            workingDayStart(
                { startHour: 8.5 },
                '2026-12-11',
                ETimeZone.EUROPE_MOSCOW,
            ).toISOString(),
        ).toBe('2026-12-11T05:30:00.000Z');
    });

    it('считается в таймзоне портала, а не сервера: Иркутск 9:00 = 01:00 UTC', () => {
        expect(
            workingDayStart(
                { startHour: 9 },
                '2026-12-11',
                ETimeZone.ASIA_IRKUTSK,
            ).toISOString(),
        ).toBe('2026-12-11T01:00:00.000Z');
    });

    it('нерабочий день — начало обычного рабочего дня того же графика', () => {
        // 12.12.2026 — суббота: граница та же, 9:00.
        expect(
            workingDayStart(
                fallbackWorkingHours(),
                '2026-12-12',
                ETimeZone.EUROPE_MOSCOW,
            ).toISOString(),
        ).toBe('2026-12-12T06:00:00.000Z');
    });

    it('негодный час — 9:00 по умолчанию; 24 — не уезжает на следующую дату', () => {
        expect(
            workingDayStart(
                { startHour: Number.NaN },
                '2026-12-11',
                ETimeZone.EUROPE_MOSCOW,
            ).toISOString(),
        ).toBe('2026-12-11T06:00:00.000Z');
        expect(
            workingDayStart(
                { startHour: 24 },
                '2026-12-11',
                ETimeZone.EUROPE_MOSCOW,
            ).toISOString(),
        ).toBe('2026-12-11T20:59:00.000Z');
    });

    it('дата не в формате YYYY-MM-DD — ошибка, а не тихий Invalid Date', () => {
        expect(() =>
            workingDayStart(
                { startHour: 9 },
                '11.12.2026',
                ETimeZone.EUROPE_MOSCOW,
            ),
        ).toThrow(/YYYY-MM-DD/);
    });
});
