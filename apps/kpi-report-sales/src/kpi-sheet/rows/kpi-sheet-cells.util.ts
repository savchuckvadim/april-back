/**
 * Ячейки строки «день × сотрудник» по колонкам листа (чистые функции).
 * «Данных нет» и «значения нет» — разное (ревью 21.12, rows#1):
 *  - null — источник не готов (телефония дня, 90 дней истории для «К
 *    исполнению») или снимка просрочек ещё не было: в существующей строке
 *    ячейка НЕ трогается (там могут быть верные числа прошлой записи), в
 *    новой — пустая;
 *  - '' — значения действительно нет (план не задан): ячейка очищается.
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

/** Данных нет — ячейку не трогать. */
const UNKNOWN: KpiSheetCell = null;
/** Значения нет — ячейку очистить. */
const NO_VALUE: KpiSheetCell = '';

function cellOf(
    column: KpiSheetColumnSpec,
    data: KpiSheetUserDay,
): KpiSheetCell {
    const { source } = column;
    switch (source.kind) {
        case 'call':
            return data.calls
                ? data.calls[CALL_BUCKET_FIELDS[source.bucket]]
                : UNKNOWN;
        case 'air':
            return data.calls ? airtimeMinutes(data.calls.secondsAll) : UNKNOWN;
        case 'event':
            if (source.due && !data.dueReady) return UNKNOWN;
            return data.kpi.get(source.innerCode) ?? 0;
        case 'plan':
            return data.plans.get(source.planCode) ?? NO_VALUE;
        case 'eod':
            return data.overdueEod ?? UNKNOWN;
    }
}

/** Ячейки строки: код колонки → значение. */
export function kpiSheetCells(
    columns: readonly KpiSheetColumnSpec[],
    data: KpiSheetUserDay,
): Map<string, KpiSheetCell> {
    return new Map(columns.map(column => [column.code, cellOf(column, data)]));
}
