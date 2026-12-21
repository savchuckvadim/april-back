/**
 * Колонка «Дата» удалена клиентом (ревью writer#1): она возвращается
 * справа, как любая наша удалённая колонка, но заполнить её надо у ВСЕХ
 * строк с ключом — дата берётся из ключа. Иначе у старых строк (вне окна
 * записи) «Дата» пуста, и следующая запись остановится на сверке строк.
 * Чистые функции.
 */
import {
    a1Block,
    type GoogleCellValue,
    type GoogleValueRangeWrite,
} from '@lib/google-sheets';
import {
    KPI_SHEET_FIXED_COLUMN,
    KPI_SHEET_ROWS,
} from '../constants/kpi-sheet.const';
import { googleSerialDay } from './kpi-sheet-cells.util';
import { kpiSheetHasHeader, kpiSheetKeyDay } from './kpi-sheet-guards.util';
import type {
    KpiSheetSnapshot,
    KpiSheetWritePlan,
} from './kpi-sheet-layout.util';

/** «Дата» добавляется к листу, у которого шапка была (её удалили). */
export const kpiSheetDayColumnRestored = (
    snapshot: KpiSheetSnapshot,
    plan: KpiSheetWritePlan,
): boolean =>
    kpiSheetHasHeader(snapshot.header) &&
    plan.addedCodes.includes(KPI_SHEET_FIXED_COLUMN.day.code);

/**
 * Даты строк с ключом в возвращённую колонку «Дата» одним диапазоном.
 * Строки, которые и так перезаписываются этой записью, и строки без ключа —
 * null (не трогать). Колонку не возвращали или писать нечего — null.
 */
export function kpiSheetDayColumnBackfill(
    title: string,
    snapshot: KpiSheetSnapshot,
    plan: KpiSheetWritePlan,
): GoogleValueRangeWrite | null {
    if (!kpiSheetDayColumnRestored(snapshot, plan)) return null;
    const column = plan.columnIndex.get(KPI_SHEET_FIXED_COLUMN.day.code);
    if (column === undefined || !snapshot.keys.length) return null;
    const rewritten = new Set(plan.updates.map(update => update.row));
    const values: GoogleCellValue[][] = snapshot.keys.map((row, index) => {
        const day = kpiSheetKeyDay(row[0]);
        const number = index + KPI_SHEET_ROWS.firstData;
        return [day && !rewritten.has(number) ? googleSerialDay(day) : null];
    });
    if (values.every(([value]) => value === null)) return null;
    const first = KPI_SHEET_ROWS.firstData;
    return {
        range: a1Block(title, column, first, column, first + values.length - 1),
        values,
    };
}
