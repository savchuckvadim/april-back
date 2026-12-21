/**
 * Рабочие дни плана по графику портала (`@lib/portal-working-hours`:
 * выходные дни недели и праздники года «день.месяц» из календаря
 * Битрикса, без него — пн–пт и праздники РФ) с переносами рабочих дней РФ
 * (`@lib/ru-work-calendar`: рабочая суббота — рабочая, перенесённый
 * выходной и праздник на будний день — выходной) и границы периода нормы
 * (неделя пн–вс, календарный месяц, квартал, год). Даты — строки
 * `YYYY-MM-DD` в местном времени портала, разбор через Date.UTC: пояс
 * сервера на день не влияет. Чистые функции.
 */
import {
    normalizeYearHoliday,
    type PortalWorkingHours,
} from '@lib/portal-working-hours/working-hours.model';
import { isoDayOfUtc } from '@lib/kpi-day-store';
import {
    PLAN_NORM_PERIOD_UNIT,
    type PlanNormPeriodUnit,
} from '../constants/plan-days.const';

/** То, что расчёту нужно от графика портала и календаря РФ. */
export type PlanWorkCalendar = Pick<
    PortalWorkingHours,
    'weekHolidays' | 'yearHolidays'
> & {
    /** Нерабочие будни РФ `YYYY-MM-DD`: праздники и перенесённые выходные. */
    extraHolidays?: ReadonlySet<string>;
    /** Рабочие субботы и воскресенья РФ `YYYY-MM-DD` (перенос). */
    extraWorkdays?: ReadonlySet<string>;
};

/** Период нормы, в который попал день: ключ и границы включительно. */
export interface PlanNormPeriod {
    key: string;
    from: string;
    to: string;
}

const partsOf = (day: string): [number, number, number] => {
    const [yyyy, mm, dd] = day.split('-').map(Number);
    return [yyyy, mm, dd];
};

const utcDate = (yyyy: number, mm: number, dd: number): Date =>
    new Date(Date.UTC(yyyy, mm - 1, dd));

/**
 * Праздники графика портала для планов: «01.01» и «1.1» — один день (в
 * графике кронов нормализации нет — там как на проде). Не дата — отброшена.
 */
export function planYearHolidays(raw: ReadonlySet<string>): Set<string> {
    return new Set(
        [...raw]
            .map(normalizeYearHoliday)
            .filter((item): item is string => item !== null),
    );
}

/** Неделя пн–вс выходит за края периода не больше чем на 6 дней. */
const WEEK_SPILL_DAYS = 6;

const yearsBetween = (first: number, last: number): number[] => {
    const years: number[] = [];
    for (let year = first; year <= last; year += 1) years.push(year);
    return years;
};

/**
 * Годы, чей календарь нужен расчёту периода: нормы на месяц, квартал и год
 * не выходят за календарный год дня, неделя — на 6 дней за края периода.
 */
export function planCalendarYears(from: string, to: string): number[] {
    const [fy, fm, fd] = partsOf(from);
    const [ty, tm, td] = partsOf(to);
    return yearsBetween(
        utcDate(fy, fm, fd - WEEK_SPILL_DAYS).getUTCFullYear(),
        utcDate(ty, tm, td + WEEK_SPILL_DAYS).getUTCFullYear(),
    );
}

/**
 * Годы самого периода `from..to` (без дней недели за краями): строгий
 * расчёт зеркала требует живой календарь РФ только для них — дни ±6 за
 * краем (недельные нормы на стыке) берутся как есть, запасной список там
 * допустим (1–6 января нерабочие и в нём).
 */
export function planPeriodYears(from: string, to: string): number[] {
    return yearsBetween(partsOf(from)[0], partsOf(to)[0]);
}

/**
 * Рабочий ли день: перенос РФ важнее всего (рабочая суббота — рабочая,
 * перенесённый выходной — нет), затем выходные дни недели и праздники
 * графика портала.
 */
export function isPlanWorkingDay(
    calendar: PlanWorkCalendar,
    day: string,
): boolean {
    if (calendar.extraWorkdays?.has(day)) return true;
    if (calendar.extraHolidays?.has(day)) return false;
    const [yyyy, mm, dd] = partsOf(day);
    const weekDay = utcDate(yyyy, mm, dd).getUTCDay();
    if (calendar.weekHolidays.includes(weekDay)) return false;
    return !calendar.yearHolidays.has(`${dd}.${mm}`);
}

/** Границы периода нормы для дня; `day` — сам день. */
export function planNormPeriodOf(
    unit: PlanNormPeriodUnit,
    day: string,
): PlanNormPeriod {
    const [yyyy, mm, dd] = partsOf(day);
    switch (unit) {
        case PLAN_NORM_PERIOD_UNIT.week: {
            // Неделя пн–вс: getUTCDay 0 — воскресенье, шаг назад до понедельника.
            const weekDay = utcDate(yyyy, mm, dd).getUTCDay();
            const back = (weekDay + 6) % 7;
            const from = isoDayOfUtc(utcDate(yyyy, mm, dd - back));
            const to = isoDayOfUtc(utcDate(yyyy, mm, dd - back + 6));
            return { key: `w:${from}`, from, to };
        }
        case PLAN_NORM_PERIOD_UNIT.month:
            return {
                key: `m:${yyyy}-${mm}`,
                from: isoDayOfUtc(utcDate(yyyy, mm, 1)),
                to: isoDayOfUtc(utcDate(yyyy, mm + 1, 0)),
            };
        case PLAN_NORM_PERIOD_UNIT.quarter: {
            const first = Math.floor((mm - 1) / 3) * 3 + 1;
            return {
                key: `q:${yyyy}-${first}`,
                from: isoDayOfUtc(utcDate(yyyy, first, 1)),
                to: isoDayOfUtc(utcDate(yyyy, first + 3, 0)),
            };
        }
        case PLAN_NORM_PERIOD_UNIT.year:
            return {
                key: `y:${yyyy}`,
                from: `${yyyy}-01-01`,
                to: `${yyyy}-12-31`,
            };
        default:
            return { key: `d:${day}`, from: day, to: day };
    }
}

/**
 * Счётчик рабочих дней периодов с запоминанием: у месяца, квартала и года
 * число считается один раз на расчёт, а не на каждый день.
 */
export class PlanWorkingDaysCounter {
    private readonly counts = new Map<string, number>();

    constructor(private readonly calendar: PlanWorkCalendar) {}

    isWorking(day: string): boolean {
        return isPlanWorkingDay(this.calendar, day);
    }

    /** Рабочих дней в периоде (включительно). */
    count(period: PlanNormPeriod): number {
        const cached = this.counts.get(period.key);
        if (cached !== undefined) return cached;
        let total = 0;
        const [yyyy, mm, dd] = partsOf(period.from);
        for (let offset = 0; ; offset += 1) {
            const day = isoDayOfUtc(utcDate(yyyy, mm, dd + offset));
            if (day > period.to) break;
            if (this.isWorking(day)) total += 1;
        }
        this.counts.set(period.key, total);
        return total;
    }
}
