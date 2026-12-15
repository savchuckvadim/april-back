import { Injectable } from '@nestjs/common';
import { PortalWorkingHoursService } from '@lib/portal-working-hours';
import { RuWorkCalendarService } from '@lib/ru-work-calendar';
import type { PlanWorkCalendar } from '../domain/plan-calendar.util';

/** Годы вокруг периода: нормы на неделю, квартал и год выходят за его края. */
function yearsAround(from: string, to: string): number[] {
    const first = Number(from.slice(0, 4)) - 1;
    const last = Number(to.slice(0, 4)) + 1;
    const years: number[] = [];
    for (let year = first; year <= last; year += 1) years.push(year);
    return years;
}

/**
 * Рабочий календарь планов: график портала (`calendar.settings.get`,
 * кэш на час, без доступа — пн–пт и праздники РФ; праздники «01.01» и
 * «1.1» приводятся к одному виду) плюс переносы рабочих дней РФ
 * (`@lib/ru-work-calendar`, как у AI-аналитики: кэш Redis, без источника —
 * праздники ТК РФ без переносов; сервис никогда не бросает). Рабочая
 * суббота РФ — рабочая, праздник или перенесённый выходной на будний
 * день — выходной. Без bitrix-состояния.
 */
@Injectable()
export class PlanWorkCalendarService {
    constructor(
        private readonly workingHours: PortalWorkingHoursService,
        private readonly ruCalendar: RuWorkCalendarService,
    ) {}

    async resolve(
        domain: string,
        from: string,
        to: string,
    ): Promise<PlanWorkCalendar> {
        const [{ hours }, years] = await Promise.all([
            this.workingHours.resolve(domain),
            this.ruCalendar.years(yearsAround(from, to)),
        ]);
        return {
            weekHolidays: hours.weekHolidays,
            yearHolidays: hours.yearHolidays,
            extraHolidays: new Set(years.flatMap(year => year.holidays)),
            extraWorkdays: new Set(years.flatMap(year => year.workingWeekends)),
        };
    }
}
