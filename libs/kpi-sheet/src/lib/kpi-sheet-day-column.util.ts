/**
 * Колонка «Дата» удалена клиентом (ревью writer#1): она возвращается
 * справа, как любая наша удалённая колонка, но заполнить её надо у ВСЕХ
 * строк с ключом — дата берётся из ключа. Иначе у строк без даты следующая
 * запись остановится на сверке строк. Даты идут в ТОМ ЖЕ batchUpdate, что
 * и код «sheet:day» в строке 2 (всё или ничего): сбой второго вызова
 * (values:batchUpdate) уже не оставит «Дату» без дат. Ячейки новой колонки
 * пусты (она правее любых данных в наших строках) или за сеткой (её
 * расширяет тот же batchUpdate раньше). Чистые функции.
 */
import type { GoogleSheetsRequest } from '@lib/google-sheets';
import {
    KPI_SHEET_FIELDS,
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

/** Отрезок подряд идущих строк с ключом: первая строка (с 0) и даты. */
interface DayRun {
    start: number;
    serials: number[];
}

/** Отрезки строк с ключом по порядку; строка без ключа рвёт отрезок. */
function dayRuns(keys: KpiSheetSnapshot['keys']): DayRun[] {
    const runs: DayRun[] = [];
    let current: DayRun | null = null;
    keys.forEach((row, index) => {
        const day = kpiSheetKeyDay(row[0]);
        if (!day) {
            current = null;
            return;
        }
        if (!current) {
            current = {
                start: index + KPI_SHEET_ROWS.firstData - 1,
                serials: [],
            };
            runs.push(current);
        }
        current.serials.push(googleSerialDay(day));
    });
    return runs;
}

/**
 * Даты строк с ключом в возвращённую колонку «Дата»: updateCells
 * (userEnteredValue.numberValue) на каждый отрезок подряд идущих строк с
 * ключом; строки без ключа не трогаются. Колонку не возвращали — [].
 */
export function kpiSheetDayColumnBackfill(
    sheetId: number,
    snapshot: KpiSheetSnapshot,
    plan: KpiSheetWritePlan,
): GoogleSheetsRequest[] {
    if (!kpiSheetDayColumnRestored(snapshot, plan)) return [];
    const column = plan.columnIndex.get(KPI_SHEET_FIXED_COLUMN.day.code);
    if (column === undefined) return [];
    return dayRuns(snapshot.keys).map(run => ({
        updateCells: {
            start: { sheetId, rowIndex: run.start, columnIndex: column },
            rows: run.serials.map(serial => ({
                values: [{ userEnteredValue: { numberValue: serial } }],
            })),
            fields: KPI_SHEET_FIELDS.value,
        },
    }));
}
