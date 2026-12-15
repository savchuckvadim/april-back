/**
 * Окно дочитки телефонии и защита от уменьшения прошедших часов. Чистые
 * функции; время — по поясу портала.
 */
import type { KpiCallHourInput, KpiCallHourMark } from '@lib/kpi-day-store';
import { DAY_STORE_CALLS_TOP_UP_MARGIN_MS } from '../../constants/day-store.const';
import { portalHourOf, portalHourStart } from '../../lib/day-store-clock.util';

const HOUR_MS = 60 * 60 * 1000;

/**
 * С какого часа дочитывать: `floor(курсор − 2 ч)`, но не раньше начала
 * сегодняшнего местного дня (прошлые дни перечитывает ночь).
 */
export function callsTopUpMark(
    domain: string,
    cursor: Date,
    today: string,
): KpiCallHourMark {
    const todayStart = portalHourStart(domain, today, 0);
    const fromCursor = new Date(
        cursor.getTime() - DAY_STORE_CALLS_TOP_UP_MARGIN_MS,
    );
    return portalHourOf(
        domain,
        fromCursor < todayStart ? todayStart : fromCursor,
    );
}

/** Прочитанные звонки окна по часам: ключ `YYYY-MM-DD|час`. */
export function callsByHour(
    rows: readonly KpiCallHourInput[],
): Map<string, number> {
    const totals = new Map<string, number>();
    for (const row of rows) {
        const key = `${row.day}|${row.hour}`;
        totals.set(key, (totals.get(key) ?? 0) + row.callsAll);
    }
    return totals;
}

/**
 * Прошедшие часы (конец часа не позже начала дочитки), где прочитано
 * меньше звонков, чем лежит: звонки из статистики не пропадают — это сбой
 * выгрузки. Строки `YYYY-MM-DD час: лежит → прочитано`.
 */
export function shrunkHours(
    domain: string,
    stored: ReadonlyMap<string, number>,
    read: ReadonlyMap<string, number>,
    startedAt: Date,
): string[] {
    const shrunk: string[] = [];
    for (const [key, storedCalls] of stored) {
        const [day, hour] = key.split('|');
        const end =
            portalHourStart(domain, day, Number(hour)).getTime() + HOUR_MS;
        if (end > startedAt.getTime()) continue;
        const readCalls = read.get(key) ?? 0;
        if (readCalls < storedCalls) {
            shrunk.push(`${day} ${hour}:00: ${storedCalls} → ${readCalls}`);
        }
    }
    return shrunk;
}
