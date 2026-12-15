/**
 * Время хранилища — МЕСТНОЕ время портала (пояс по домену, как у
 * PortalModel.getTimezone), а не сервера: запись события несёт местное
 * время, день события совпадает с днём портала, и фильтр TIMESTAMP_X
 * Битрикс понимает в местном времени портала. Чистые функции.
 */
import { resolveTimeZone } from '@lib/sales-ai-analytics';
import { resolveTimezoneByDomain } from '@lib/shared/lib/date';
import { shiftIsoDay } from '@lib/kpi-day-store';
import { DAY_STORE_TODAY_THROTTLE_MS } from '../constants/day-store.const';

/** Местные часы портала в момент: части даты и времени. */
interface LocalParts {
    year: string;
    month: string;
    day: string;
    hour: string;
    minute: string;
    second: string;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(domain: string): Intl.DateTimeFormat {
    const timeZone = resolveTimeZone(resolveTimezoneByDomain(domain));
    const cached = formatters.get(timeZone);
    if (cached) return cached;
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
    formatters.set(timeZone, formatter);
    return formatter;
}

function localParts(domain: string, moment: Date): LocalParts {
    const parts = formatterFor(domain).formatToParts(moment);
    const pick = (type: Intl.DateTimeFormatPartTypes): string =>
        parts.find(part => part.type === type)?.value ?? '';
    return {
        year: pick('year'),
        month: pick('month'),
        day: pick('day'),
        hour: pick('hour'),
        minute: pick('minute'),
        second: pick('second'),
    };
}

/** Местный день портала в момент (YYYY-MM-DD). */
export function portalDayOf(domain: string, moment: Date): string {
    const { year, month, day } = localParts(domain, moment);
    return `${year}-${month}-${day}`;
}

/** Местный день и час портала в момент. */
export function portalHourOf(
    domain: string,
    moment: Date,
): { day: string; hour: number } {
    const { year, month, day, hour } = localParts(domain, moment);
    return { day: `${year}-${month}-${day}`, hour: Number(hour) };
}

/** Смещение местных часов портала от UTC в момент, мс. */
function offsetMs(domain: string, moment: Date): number {
    const { year, month, day, hour, minute, second } = localParts(
        domain,
        moment,
    );
    const local = Date.UTC(+year, +month - 1, +day, +hour, +minute, +second);
    return local - (moment.getTime() - (moment.getTime() % 1000));
}

/**
 * Начало местного часа портала (день `YYYY-MM-DD`, час 0–23) как момент.
 * Смещение уточняется дважды — верно и около перевода стрелок.
 */
export function portalHourStart(
    domain: string,
    day: string,
    hour: number,
): Date {
    const [year, month, date] = day.split('-').map(Number);
    const naive = Date.UTC(year, month - 1, date, hour);
    const first = naive - offsetMs(domain, new Date(naive));
    return new Date(naive - offsetMs(domain, new Date(first)));
}

/** Сегодняшний день портала YYYY-MM-DD. */
export function portalToday(domain: string, now: Date): string {
    return portalDayOf(domain, now);
}

/** Момент → `DD.MM.YYYY HH:mm:ss` в МЕСТНОМ времени портала (фильтры Битрикса). */
export function bitrixLocalDateTime(domain: string, moment: Date): string {
    const { year, month, day, hour, minute, second } = localParts(
        domain,
        moment,
    );
    return `${day}.${month}.${year} ${hour}:${minute}:${second}`;
}

/**
 * День закрывается, когда он старше вчерашнего дня портала: вчерашний
 * ещё дописывается (финалы, поздние отметки), позавчерашний — уже нет.
 */
export function isClosableDay(day: string, today: string): boolean {
    return day < shiftIsoDay(today, -1);
}

/** Попытка за сегодня была недавно (удачная или нет) — не повторять. */
export function isTodayThrottled(
    attemptAt: Date | null,
    now: Date,
    throttleMs: number = DAY_STORE_TODAY_THROTTLE_MS,
): boolean {
    return (
        attemptAt !== null && now.getTime() - attemptAt.getTime() < throttleMs
    );
}

/** Дни ночной перечитки: `daysBack` дней до вчерашнего включительно. */
export function nightlyRange(
    today: string,
    daysBack: number,
): { from: string; to: string } {
    return { from: shiftIsoDay(today, -daysBack), to: shiftIsoDay(today, -1) };
}
