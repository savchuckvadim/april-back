import { BadRequestException } from '@nestjs/common';
import {
    dbToIsoDay,
    isoDayToDb,
    localDateTimeToDb,
} from '../lib/kpi-db-date.util';
import { assertDayRange } from '../lib/kpi-day-range.util';
import {
    daysInRange,
    enumerateIsoDays,
    isIsoDay,
    monthsSpanned,
    shiftIsoDay,
    splitIsoRangeByMonths,
} from '../lib/kpi-day.util';

describe('дни хранилища', () => {
    it('проверка дня, сдвиг через границы месяца и года', () => {
        expect(isIsoDay('2026-02-28')).toBe(true);
        expect(isIsoDay('2026-02-31')).toBe(false);
        expect(isIsoDay('14.12.2026')).toBe(false);
        expect(shiftIsoDay('2026-12-31', 1)).toBe('2027-01-01');
        expect(shiftIsoDay('2026-03-01', -1)).toBe('2026-02-28');
    });

    it('перечисление дней включительно; перевёрнутый диапазон — пусто', () => {
        expect(enumerateIsoDays('2026-12-30', '2027-01-02')).toEqual([
            '2026-12-30',
            '2026-12-31',
            '2027-01-01',
            '2027-01-02',
        ]);
        expect(enumerateIsoDays('2026-12-02', '2026-12-01')).toEqual([]);
    });

    it('загрузка истории режется по календарным месяцам', () => {
        expect(splitIsoRangeByMonths('2026-01-15', '2026-03-10')).toEqual([
            { from: '2026-01-15', to: '2026-01-31' },
            { from: '2026-02-01', to: '2026-02-28' },
            { from: '2026-03-01', to: '2026-03-10' },
        ]);
        expect(splitIsoRangeByMonths('2026-12-05', '2026-12-05')).toEqual([
            { from: '2026-12-05', to: '2026-12-05' },
        ]);
        expect(splitIsoRangeByMonths('2026-11-20', '2027-01-03')).toHaveLength(
            3,
        );
        expect(monthsSpanned('2026-01-31', '2027-12-01')).toBe(24);
    });

    it('местное время портала уходит в колонку без сдвига пояса', () => {
        expect(localDateTimeToDb('2026-12-14 23:45:10').toISOString()).toBe(
            '2026-12-14T23:45:10.000Z',
        );
        expect(isoDayToDb('2026-12-14').toISOString()).toBe(
            '2026-12-14T00:00:00.000Z',
        );
        expect(dbToIsoDay(new Date('2026-12-14T00:00:00.000Z'))).toBe(
            '2026-12-14',
        );
        expect(() => localDateTimeToDb('14.12.2026')).toThrow();
    });

    it('проверка диапазона админ-ручки: формат, порядок, ширина', () => {
        expect(() =>
            assertDayRange('2026-12-01', '2026-12-14', { days: 400 }),
        ).not.toThrow();
        expect(() =>
            assertDayRange('2026-12-15', '2026-12-14', { days: 400 }),
        ).toThrow(BadRequestException);
        expect(() =>
            assertDayRange('2026-02-30', '2026-03-01', { days: 400 }),
        ).toThrow(BadRequestException);
        expect(() =>
            assertDayRange('2024-01-01', '2026-01-01', { months: 24 }),
        ).toThrow(BadRequestException);
    });

    it('ширина считается арифметикой, годы вне 2020–2100 — 400 без перебора дней', () => {
        expect(daysInRange('2026-01-01', '2026-12-31')).toBe(365);
        expect(daysInRange('2026-12-02', '2026-12-01')).toBe(0);
        expect(() =>
            assertDayRange('2026-01-01', '9999-12-31', { days: 400 }),
        ).toThrow(BadRequestException);
        expect(() =>
            assertDayRange('2019-12-31', '2020-01-01', { days: 400 }),
        ).toThrow(BadRequestException);
        expect(() =>
            assertDayRange('2100-12-01', '2100-12-31', { days: 400 }),
        ).not.toThrow();
    });
});
