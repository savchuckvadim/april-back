/**
 * Местное время портала ↔ колонки DATETIME/DATE MySQL через Prisma.
 *
 * Prisma пишет Date его UTC-компонентами, MySQL DATETIME пояса не хранит.
 * Чтобы в колонке лежало местное время портала «как есть», строка
 * `YYYY-MM-DD HH:mm:ss` превращается в Date с теми же UTC-компонентами;
 * при чтении — обратно. Пояс сервера ни на что не влияет.
 */
import { isoDayOfUtc } from './kpi-day.util';

const DATE_TIME_RE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;

/** `YYYY-MM-DD HH:mm:ss` → Date для DATETIME; кривая строка — ошибка. */
export function localDateTimeToDb(value: string): Date {
    const match = DATE_TIME_RE.exec(value);
    if (!match) {
        throw new Error(`Неверное местное время «${value}»`);
    }
    const [, yyyy, mm, dd, hh, mi, ss] = match.map(Number);
    return new Date(Date.UTC(yyyy, mm - 1, dd, hh, mi, ss));
}

/** `YYYY-MM-DD` → Date для DATE (полночь UTC — тот же день в колонке). */
export function isoDayToDb(day: string): Date {
    const [yyyy, mm, dd] = day.split('-').map(Number);
    return new Date(Date.UTC(yyyy, mm - 1, dd));
}

/** DATETIME из БД → местное время `YYYY-MM-DD HH:mm:ss` (UTC-компоненты как есть). */
export const dbToLocalDateTime = (value: Date): string =>
    value.toISOString().slice(0, 19).replace('T', ' ');

/** DATE из БД → `YYYY-MM-DD`. */
export const dbToIsoDay = (value: Date): string => isoDayOfUtc(value);
