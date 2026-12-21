/**
 * Проверки нашего листа перед записью — общие для записи и «Проверить
 * доступ» (ревью 21.12, writer#1, surface#1 и п. 21). Чистые функции;
 * нарушение — `KpiSheetError(layout_broken)` со своим текстом для админки.
 *  - раскладка: шапка есть, а в A2 не код ключа — колонки сдвинуты;
 *  - строки: у каждой строки с ключом «Дата» совпадает с днём ключа — иначе
 *    лист отсортировали без скрытой колонки A, и номера строк врут.
 */
import type { GoogleReadValue } from '@lib/google-sheets';
import {
    KPI_SHEET_FIXED_COLUMN,
    KPI_SHEET_FIXED_COLUMNS,
    KPI_SHEET_KEY_SEPARATOR,
    KPI_SHEET_ROWS,
} from '../constants/kpi-sheet.const';
import {
    KPI_SHEET_ERROR,
    KPI_SHEET_LAYOUT_TEXT,
    KpiSheetError,
} from '../constants/kpi-sheet-messages.const';
import { googleSerialDay } from './kpi-sheet-cells.util';

type SheetRows = readonly (readonly GoogleReadValue[])[];

const textOf = (value: GoogleReadValue | undefined): string =>
    value === undefined ? '' : String(value).trim();

/** Есть ли шапка (хоть одна непустая ячейка строк 1–2). */
export const kpiSheetHasHeader = (header: SheetRows): boolean =>
    header.some(row => row.some(value => textOf(value) !== ''));

/** Нет ни шапки, ни ключей. */
export const kpiSheetLooksEmpty = (
    header: SheetRows,
    keys: SheetRows,
): boolean =>
    !kpiSheetHasHeader(header) && !keys.some(row => textOf(row[0]) !== '');

/** В A2 — код ключа строки (лист разложен как наш). */
export const kpiSheetHasKeyCode = (header: SheetRows): boolean =>
    textOf(header[1]?.[0]) === KPI_SHEET_FIXED_COLUMN.key.code;

/** Колонка «Дата» по строке кодов; шапки нет — её место в нашей раскладке. */
export function kpiSheetDateColumn(header: SheetRows): number {
    const found = (header[1] ?? []).findIndex(
        value => textOf(value) === KPI_SHEET_FIXED_COLUMN.day.code,
    );
    return found >= 0
        ? found
        : KPI_SHEET_FIXED_COLUMNS.findIndex(
              column => column.code === KPI_SHEET_FIXED_COLUMN.day.code,
          );
}

/** Шапка есть, а в A2 не код ключа — колонки сдвинуты. */
export function assertKpiSheetLayout(header: SheetRows): void {
    if (kpiSheetHasHeader(header) && !kpiSheetHasKeyCode(header)) {
        throw new KpiSheetError(
            KPI_SHEET_ERROR.layoutBroken,
            `В ячейке A${KPI_SHEET_ROWS.codes} нашего листа не код ключа строки — колонку ключей сдвинули`,
            KPI_SHEET_LAYOUT_TEXT.shifted,
        );
    }
}

const KEY_RE = new RegExp(
    `^(\\d{4}-\\d{2}-\\d{2})\\${KPI_SHEET_KEY_SEPARATOR}\\d+$`,
);

/**
 * У каждой строки с ключом «Дата» = день ключа (`dates[i]` — дата строки
 * `keys[i]`, без форматирования — серийный номер). Имя менеджера не
 * сравниваем: его законно меняют. Есть расхождение — стоп всей записи.
 */
export function assertKpiSheetRowsAttached(
    keys: SheetRows,
    dates: readonly (GoogleReadValue | undefined)[],
): void {
    const detached: number[] = [];
    keys.forEach((row, index) => {
        const key = textOf(row[0]);
        if (!key) return;
        const day = KEY_RE.exec(key)?.[1];
        if (!day || dates[index] !== googleSerialDay(day)) {
            detached.push(index + KPI_SHEET_ROWS.firstData);
        }
    });
    if (detached.length) {
        throw new KpiSheetError(
            KPI_SHEET_ERROR.layoutBroken,
            `Строк, у которых «Дата» не совпадает с днём ключа: ${detached.length} (первая — строка ${detached[0]})`,
            KPI_SHEET_LAYOUT_TEXT.detachedRows,
        );
    }
}
