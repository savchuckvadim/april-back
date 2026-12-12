import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { ETimeZone } from '@lib/shared/lib/date';
import {
    DEFAULT_WORKING_HOURS,
    PortalWorkingHours,
} from './working-hours.model';

dayjs.extend(utc);
dayjs.extend(timezone);

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MINUTES_IN_DAY = 24 * 60;

/**
 * Начало рабочего дня календарной даты `date` (YYYY-MM-DD) по графику
 * портала — момент `startHour` (8.5 → 8:30) в ТАЙМЗОНЕ ПОРТАЛА.
 *
 * Тот же график, по которому ночной заявке ставится срок (9:00 + час
 * SLA): `PortalWorkingHoursService.resolve` → `hours.startHour`.
 *
 * Нерабочий день (выходной, праздник) — начало ОБЫЧНОГО рабочего дня того
 * же графика: у графика один час начала, а дню нужна граница «до начала
 * рабочего дня / после» и в субботу. Негодный час (не число, вне 0–24) —
 * час графика по умолчанию (9:00); 24 и больше прижимается к 23:59, чтобы
 * начало не уехало на следующую дату.
 *
 * Строится от настенного времени в TZ портала (`dayjs.tz('YYYY-MM-DDTHH:mm')`),
 * а не прибавлением часов к полуночи, — переход на летнее время не сдвигает
 * границу.
 *
 * @throws Error — `date` не в формате YYYY-MM-DD.
 */
export function workingDayStart(
    hours: Pick<PortalWorkingHours, 'startHour'>,
    date: string,
    tz: ETimeZone,
): Date {
    if (!DAY_RE.test(date)) {
        throw new Error(
            `Дата «${date}» не в формате YYYY-MM-DD — начало рабочего дня не посчитать.`,
        );
    }
    const hour =
        Number.isFinite(hours.startHour) &&
        hours.startHour >= 0 &&
        hours.startHour <= 24
            ? hours.startHour
            : DEFAULT_WORKING_HOURS.startHour;
    const minutes = Math.min(Math.round(hour * 60), MINUTES_IN_DAY - 1);
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mm = String(minutes % 60).padStart(2, '0');
    return dayjs.tz(`${date}T${hh}:${mm}:00`, tz).toDate();
}
