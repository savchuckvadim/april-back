/**
 * Состояние дня записи в Google-таблицу для админки (ревью 21.12,
 * surface#2–#4): куда записан день, последняя ошибка по времени попытки.
 * Без состояния.
 */
import {
    KPI_DAY_SYNC_STATUS,
    KPI_DAY_VIEW_STATUS,
    type KpiDaySheetWriteMark,
    type KpiDaySyncState,
} from '@lib/kpi-day-store';
import { KPI_SHEET_STATUS_NOTE } from '../constants/kpi-sheet-messages.const';
import type {
    KpiSheetDayStatus,
    KpiSheetLastError,
} from '../types/kpi-sheet-admin.type';

/** Куда пишется портал сейчас (из настроек); таблица не задана — id null. */
export interface KpiSheetCurrentTarget {
    spreadsheetId: string | null;
    tabName: string;
}

/**
 * День записан в другой файл или лист, чем указан сейчас. Метки без
 * таблицы (записаны до того, как её стали хранить) и портал без таблицы
 * в настройках — не «другой»: сравнивать не с чем.
 */
export function writtenElsewhere(
    mark: KpiDaySheetWriteMark | null | undefined,
    current: KpiSheetCurrentTarget,
): boolean {
    if (!mark?.spreadsheetId || !current.spreadsheetId) return false;
    return (
        mark.spreadsheetId !== current.spreadsheetId ||
        mark.tabName !== current.tabName
    );
}

/**
 * День для админки. Записан в другой файл или лист — для текущей таблицы
 * он «не писался» (строк 0) с пометкой; у ошибки пометка та же, статус —
 * ошибка. syncedAt — последняя удачная запись, attemptedAt — последняя
 * попытка.
 */
export function kpiSheetDayStatus(
    day: string,
    state: KpiDaySyncState | undefined,
    current: KpiSheetCurrentTarget,
): KpiSheetDayStatus {
    if (!state) {
        return {
            day,
            status: KPI_DAY_VIEW_STATUS.missing,
            rowsCount: 0,
            syncedAt: null,
            attemptedAt: null,
            error: null,
            note: null,
            write: null,
        };
    }
    const elsewhere = writtenElsewhere(state.sheetWrite, current);
    const okElsewhere = elsewhere && state.status === KPI_DAY_SYNC_STATUS.ok;
    return {
        day,
        status: okElsewhere ? KPI_DAY_VIEW_STATUS.missing : state.status,
        rowsCount: elsewhere ? 0 : state.rowsCount,
        syncedAt: state.syncedAt?.toISOString() ?? null,
        attemptedAt: state.attemptedAt?.toISOString() ?? null,
        error: state.error,
        note: elsewhere ? KPI_SHEET_STATUS_NOTE.otherTarget : null,
        write: state.sheetWrite ?? null,
    };
}

/**
 * Последняя ошибка портала, если после неё не было удачной записи: по
 * моменту ПОПЫТКИ, а не по дню — ночь пишет несколько дней, и упавший
 * старый день не прячется за записанными новыми (одна ночь — один момент,
 * поэтому «не раньше»).
 */
export function kpiSheetLastError(
    failed: KpiDaySyncState | null,
    written: KpiDaySyncState | null,
): KpiSheetLastError | null {
    if (!failed) return null;
    const failedAt = failed.attemptedAt?.getTime() ?? 0;
    const writtenAt = written?.attemptedAt?.getTime() ?? 0;
    if (written && writtenAt > failedAt) return null;
    return {
        day: failed.day,
        at: failed.attemptedAt?.toISOString() ?? null,
        error: failed.error ?? '',
    };
}
