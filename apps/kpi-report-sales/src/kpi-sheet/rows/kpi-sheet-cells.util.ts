/**
 * Ячейки строки «день × сотрудник» по колонкам листа (чистые функции).
 * Нет данных — пустая ячейка (''), не 0: телефония дня не готова, план не
 * задан, снимка просрочек не было, «К исполнению» без 90 дней истории.
 * Ноль — только когда данные есть и событий не было.
 */
import type { KpiSheetCell } from '@lib/kpi-sheet';
import { CALL_BUCKET_FIELDS } from '../../day-store/calls/lib/call-hour-rollup.util';
import type {
    KpiSheetColumnSpec,
    KpiSheetUserDay,
} from '../types/kpi-sheet-app.type';

const SECONDS_PER_MINUTE = 60;

/** Эфир в минутах с одним знаком. */
export const airtimeMinutes = (seconds: number): number =>
    Math.round((seconds / SECONDS_PER_MINUTE) * 10) / 10;

const EMPTY: KpiSheetCell = '';

function cellOf(
    column: KpiSheetColumnSpec,
    data: KpiSheetUserDay,
): KpiSheetCell {
    const { source } = column;
    switch (source.kind) {
        case 'call':
            return data.calls
                ? data.calls[CALL_BUCKET_FIELDS[source.bucket]]
                : EMPTY;
        case 'air':
            return data.calls ? airtimeMinutes(data.calls.secondsAll) : EMPTY;
        case 'event':
            if (source.due && !data.dueReady) return EMPTY;
            return data.kpi.get(source.innerCode) ?? 0;
        case 'plan':
            return data.plans.get(source.planCode) ?? EMPTY;
        case 'eod':
            return data.overdueEod ?? EMPTY;
    }
}

/** Ячейки строки: код колонки → значение. */
export function kpiSheetCells(
    columns: readonly KpiSheetColumnSpec[],
    data: KpiSheetUserDay,
): Map<string, KpiSheetCell> {
    return new Map(columns.map(column => [column.code, cellOf(column, data)]));
}
