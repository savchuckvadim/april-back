/**
 * «День готов к сверке и отчёту» — у дня есть ПОЛНАЯ загрузка без ошибки,
 * начатая не раньше конца этого дня по местному времени портала (строку
 * состояния источника пишут только полные загрузки, syncedAt — момент
 * начала). Так отсекается и «вчера до ночной перечитки», и день, который
 * пока видела только дочитка. У телефонии — ещё запас на длину звонка
 * (звонок попадает в статистику после окончания): `graceMs`. Чистые
 * функции.
 */
import {
    enumerateIsoDays,
    KPI_DAY_SYNC_STATUS,
    shiftIsoDay,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import { portalHourStart } from './day-store-clock.util';

/** Состояние дня — готовая полная загрузка после конца дня (+ запас). */
export function isDayReady(
    domain: string,
    state: KpiDaySyncState,
    graceMs = 0,
): boolean {
    if (state.status !== KPI_DAY_SYNC_STATUS.ok || state.syncedAt === null) {
        return false;
    }
    const dayEnd = portalHourStart(domain, shiftIsoDay(state.day, 1), 0);
    return state.syncedAt.getTime() >= dayEnd.getTime() + graceMs;
}

/** Дни [from..to] без готовой полной загрузки (по возрастанию). */
export function unreadyDays(
    domain: string,
    states: readonly KpiDaySyncState[],
    from: string,
    to: string,
    graceMs = 0,
): string[] {
    const ready = new Set(
        states
            .filter(state => isDayReady(domain, state, graceMs))
            .map(state => state.day),
    );
    return enumerateIsoDays(from, to).filter(day => !ready.has(day));
}

/** Сколько неготовых дней назвать в журнале. */
const UNREADY_DAYS_SAMPLE = 3;

/** Неготовые дни словами: «28 (2026-06-03, 2026-06-04, 2026-06-05, …)». */
export function describeUnreadyDays(days: readonly string[]): string {
    const sample = days.slice(0, UNREADY_DAYS_SAMPLE).join(', ');
    const rest = days.length > UNREADY_DAYS_SAMPLE ? ', …' : '';
    return `${days.length} (${sample}${rest})`;
}
