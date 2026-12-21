/**
 * Ячейки нашего листа для Google (чистые функции): дата — число-серийник
 * Google (дни от 30.12.1899; вид даты даёт формат колонки «Дата»), числа —
 * числами, текст — как есть (`stringValue` формулой не становится, как RAW).
 * Новые строки пишутся с маской `userEnteredValue` — формат ячеек клиента
 * не сбрасывается (ревью 21.12, writer#4).
 */
import type { GoogleCellData, GoogleCellValue } from '@lib/google-sheets';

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
export function toGoogleCell(value: GoogleCellValue): GoogleCellData {
    if (value === null || value === '') return {};
    if (typeof value === 'number') {
        return { userEnteredValue: { numberValue: value } };
    }
    if (typeof value === 'boolean') {
        return { userEnteredValue: { boolValue: value } };
    }
    return { userEnteredValue: { stringValue: value } };
}
