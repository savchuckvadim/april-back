/**
 * Ячейки нашего листа для Google (чистые функции): дата — число-серийник
 * Google (дни от 30.12.1899) с форматом даты колонки, числа — числами,
 * текст — как есть (`stringValue` формулой не становится, как RAW).
 */
import type { GoogleCellData, GoogleCellValue } from '@lib/google-sheets';
import { KPI_SHEET_DATE_FORMAT } from '../constants/kpi-sheet.const';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Нулевой день серийных дат Google Таблиц. */
const SERIAL_EPOCH_UTC = Date.UTC(1899, 11, 30);

/** `YYYY-MM-DD` → серийный номер дня Google (2026-12-20 → 46376). */
export function googleSerialDay(day: string): number {
    const [year, month, date] = day.split('-').map(Number);
    return Math.round(
        (Date.UTC(year, month - 1, date) - SERIAL_EPOCH_UTC) / DAY_MS,
    );
}

/** Значение новой строки → ячейка `appendCells`; null и '' — пустая. */
export function toGoogleCell(
    value: GoogleCellValue,
    isDate: boolean,
): GoogleCellData {
    if (value === null || value === '') return {};
    if (typeof value === 'number') {
        return isDate
            ? {
                  userEnteredValue: { numberValue: value },
                  userEnteredFormat: {
                      numberFormat: { ...KPI_SHEET_DATE_FORMAT },
                  },
              }
            : { userEnteredValue: { numberValue: value } };
    }
    if (typeof value === 'boolean') {
        return { userEnteredValue: { boolValue: value } };
    }
    return { userEnteredValue: { stringValue: value } };
}
