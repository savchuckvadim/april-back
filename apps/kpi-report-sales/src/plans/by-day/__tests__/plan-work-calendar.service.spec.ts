import { PlanWorkCalendarService } from '../services/plan-work-calendar.service';
import { isPlanWorkingDay } from '../domain/plan-calendar.util';

describe('PlanWorkCalendarService — график портала и переносы РФ', () => {
    it('праздники и рабочие выходные РФ за годы вокруг периода добавляются к графику портала', async () => {
        const workingHours = {
            resolve: jest.fn().mockResolvedValue({
                hours: {
                    weekHolidays: [0, 6],
                    yearHolidays: new Set(['1.1']),
                },
                timezone: 'Asia/Novosibirsk',
            }),
        };
        const ruCalendar = {
            years: jest.fn().mockResolvedValue([
                {
                    year: 2026,
                    holidays: ['2026-01-02', '2026-01-09'],
                    workingWeekends: ['2026-11-07'],
                    shortDays: [],
                    source: 'live',
                },
            ]),
        };
        const service = new PlanWorkCalendarService(
            workingHours as never,
            ruCalendar as never,
        );

        const calendar = await service.resolve(
            'alfacentr.bitrix24.ru',
            '2026-11-01',
            '2026-11-30',
        );

        expect(ruCalendar.years).toHaveBeenCalledWith([2025, 2026, 2027]);
        expect(isPlanWorkingDay(calendar, '2026-11-07')).toBe(true);
        expect(isPlanWorkingDay(calendar, '2026-01-09')).toBe(false);
        expect(isPlanWorkingDay(calendar, '2026-01-01')).toBe(false);
        expect(isPlanWorkingDay(calendar, '2026-11-09')).toBe(true);
    });
});
