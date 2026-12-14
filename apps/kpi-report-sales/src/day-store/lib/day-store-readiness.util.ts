/**
 * «День готов к сверке» — у дня есть ПОЛНАЯ загрузка без ошибки, начатая
 * после конца этого дня по местному времени портала (строка kpi_day_sync
 * с source events: её пишут только полные загрузки, syncedAt — момент
 * начала). Так отсекается и «вчера до ночной перечитки», и день, который
 * пока видела только дочитка. Чистые функции.
 */
import {
    enumerateIsoDays,
    KPI_DAY_SYNC_STATUS,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import { portalDayOf } from './day-store-clock.util';

/** Состояние дня — готовая полная загрузка после конца дня. */
export function isDayReady(domain: string, state: KpiDaySyncState): boolean {
    return (
        state.status === KPI_DAY_SYNC_STATUS.ok &&
        state.syncedAt !== null &&
        portalDayOf(domain, state.syncedAt) > state.day
    );
}

/** Дни [from..to] без готовой полной загрузки (по возрастанию). */
export function unreadyDays(
    domain: string,
    states: readonly KpiDaySyncState[],
    from: string,
    to: string,
): string[] {
    const ready = new Set(
        states
            .filter(state => isDayReady(domain, state))
            .map(state => state.day),
    );
    return enumerateIsoDays(from, to).filter(day => !ready.has(day));
}
