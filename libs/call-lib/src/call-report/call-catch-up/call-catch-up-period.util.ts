import { CALL_CATCH_UP_MAX_DAYS_BACK } from './call-catch-up.types';

/**
 * Период догона — календарные дни по Москве (все клиенты в РФ, часовой пояс
 * портал не хранит). Дата — строка YYYY-MM-DD; границы считаются чистыми
 * функциями, чтобы админка (проверка) и воркер (окно запроса) не расходились.
 */

const MS_IN_HOUR = 3_600_000;
const MS_IN_DAY = 24 * MS_IN_HOUR;
/** Москва — UTC+3 круглый год. */
const MOSCOW_OFFSET_HOURS = 3;
const MOSCOW_OFFSET_SUFFIX = '+03:00';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Период, который просят догнать. */
export interface CallCatchUpPeriod {
    dateFrom: string;
    dateTo: string;
}

/** Окно запроса к телефонии: ISO-границы (начало не включается, конец — тоже). */
export interface CallCatchUpWindow {
    sinceIso: string;
    untilIso: string;
}

/** Момент полуночи даты по Москве, мс; не дата — NaN. */
function moscowMidnightMs(date: string): number {
    if (!DATE_PATTERN.test(date)) return Number.NaN;
    const ms = Date.parse(`${date}T00:00:00${MOSCOW_OFFSET_SUFFIX}`);
    // «2026-02-31» разбирается как март — сверяем обратно.
    return Number.isFinite(ms) && dateOfMoscowMs(ms) === date ? ms : Number.NaN;
}

/** Календарная дата по Москве для момента времени. */
function dateOfMoscowMs(ms: number): string {
    return new Date(ms + MOSCOW_OFFSET_HOURS * MS_IN_HOUR)
        .toISOString()
        .slice(0, 10);
}

/** Сегодняшняя дата по Москве. */
export const moscowToday = (now: Date): string => dateOfMoscowMs(now.getTime());

/** Дата на `days` суток позже (или раньше, если число отрицательное). */
export function shiftDate(date: string, days: number): string {
    return dateOfMoscowMs(moscowMidnightMs(date) + days * MS_IN_DAY);
}

/** Самая ранняя дата, с которой можно просить догон. */
export const earliestCatchUpDate = (now: Date): string =>
    shiftDate(moscowToday(now), -CALL_CATCH_UP_MAX_DAYS_BACK);

/**
 * Проверка периода: текст отказа словами, без кодов; null — период годится.
 * Начало не раньше, чем за 62 суток (решение владельца 30.11.2026),
 * конец не в будущем, начало не позже конца.
 */
export function validateCatchUpPeriod(
    period: CallCatchUpPeriod,
    now: Date,
): string | null {
    const from = moscowMidnightMs(period.dateFrom);
    const to = moscowMidnightMs(period.dateTo);
    if (Number.isNaN(from) || Number.isNaN(to)) {
        return 'Даты нужно указывать в виде ГГГГ-ММ-ДД, например 2026-11-01.';
    }
    if (from > to) {
        return 'Начало периода не может быть позже его конца.';
    }
    if (period.dateTo > moscowToday(now)) {
        return 'Конец периода не может быть в будущем.';
    }
    const earliest = earliestCatchUpDate(now);
    if (period.dateFrom < earliest) {
        return `Период можно брать не дальше ${CALL_CATCH_UP_MAX_DAYS_BACK} суток назад: начало не раньше ${earliest}.`;
    }
    return null;
}

/**
 * Окно запроса к телефонии. Фильтр телефонии строгий («позже начала»,
 * «раньше конца»), поэтому начало сдвинуто на секунду назад — звонок ровно в
 * полночь не теряется; конец — полночь следующих суток, сам день включён.
 */
export function catchUpWindowOf(period: CallCatchUpPeriod): CallCatchUpWindow {
    const since = moscowMidnightMs(period.dateFrom) - 1000;
    const until = moscowMidnightMs(shiftDate(period.dateTo, 1));
    return {
        sinceIso: new Date(since).toISOString(),
        untilIso: new Date(until).toISOString(),
    };
}
