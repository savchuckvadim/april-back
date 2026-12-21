/**
 * Раскладка записи на наш лист (чистые функции): по прочитанным строкам
 * 1–2 (подписи и коды) и колонке ключей — какие колонки где, какие строки
 * обновить по номеру, какие дописать. Сопоставление колонок — ПО КОДУ:
 * новые коды встают справа от последней занятой колонки шапки, исчезнувшие
 * остаются как есть, в чужих колонках (без нашего кода) значения — null
 * («не трогать»). Ключ строки встречается на листе дважды (дубль руками) —
 * обновляются обе строки.
 */
import type { GoogleCellValue, GoogleReadValue } from '@lib/google-sheets';
import {
    KPI_SHEET_FIXED_COLUMN,
    KPI_SHEET_FIXED_COLUMNS,
    KPI_SHEET_ROWS,
    kpiSheetRowKey,
} from '../constants/kpi-sheet.const';
import {
    KPI_SHEET_ERROR,
    KpiSheetError,
} from '../constants/kpi-sheet-messages.const';
import type {
    KpiSheetColumn,
    KpiSheetDayWriteCounts,
    KpiSheetRow,
    KpiSheetTable,
} from '../types/kpi-sheet-table.type';
import { googleSerialDay } from './kpi-sheet-cells.util';

/** Что прочитано с листа перед записью. */
export interface KpiSheetSnapshot {
    /** Строки 1–2 (подписи и коды) как пришли: хвост пустых не приходит. */
    header: readonly (readonly GoogleReadValue[])[];
    /** Колонка ключей с 3-й строки: элемент i — строка i + 3. */
    keys: readonly (readonly GoogleReadValue[])[];
    /**
     * С какой колонки (с 0) ставить новые коды: правее шапки клиент мог
     * завести колонку без подписи — её данные в наших строках не трогаем.
     * Не задано — сразу за последней колонкой шапки.
     */
    minFreeColumn?: number;
}

/** Строка листа к перезаписи по номеру (с 1). */
export interface KpiSheetRowUpdate {
    row: number;
    values: GoogleCellValue[];
}

/** Новая строка (null — чужая колонка). */
export interface KpiSheetRowAppend {
    day: string;
    values: GoogleCellValue[];
}

export interface KpiSheetWritePlan {
    /** Код нашей колонки → индекс колонки листа (с 0). */
    columnIndex: ReadonlyMap<string, number>;
    /** Коды, которых на листе не было (встают справа). */
    addedCodes: string[];
    /** Сколько колонок нужно сетке листа. */
    width: number;
    /** Строки 1 и 2 шириной `width`: null — чужая колонка. */
    labels: GoogleCellValue[];
    codes: GoogleCellValue[];
    updates: KpiSheetRowUpdate[];
    appends: KpiSheetRowAppend[];
    byDay: Map<string, KpiSheetDayWriteCounts>;
    updated: number;
    appended: number;
}

const textOf = (value: GoogleReadValue | undefined): string =>
    value === undefined ? '' : String(value).trim();

/** Ширина шапки: сколько колонок занято в строках 1–2 (хвост пустых не приходит). */
export const kpiSheetHeaderWidth = (
    header: KpiSheetSnapshot['header'],
): number => Math.max(0, ...header.slice(0, 2).map(row => row.length));

/** Есть ли на листе шапка (хоть одна непустая ячейка строк 1–2). */
const hasHeader = (header: KpiSheetSnapshot['header']): boolean =>
    header.some(row => row.some(value => textOf(value) !== ''));

/** Наши колонки по порядку без повторов кода: постоянные, затем таблицы. */
function ourColumns(table: KpiSheetTable): KpiSheetColumn[] {
    const seen = new Set<string>();
    return [...KPI_SHEET_FIXED_COLUMNS, ...table.columns].filter(column => {
        if (seen.has(column.code)) return false;
        seen.add(column.code);
        return true;
    });
}

/** Код → индекс: с листа, новые — справа от занятой шапки. */
function placeColumns(
    snapshot: KpiSheetSnapshot,
    columns: readonly KpiSheetColumn[],
): { index: Map<string, number>; added: string[] } {
    const [labels = [], codes = []] = snapshot.header;
    const existing = new Map<string, number>();
    codes.forEach((value, position) => {
        const code = textOf(value);
        if (code && !existing.has(code)) existing.set(code, position);
    });
    let next = Math.max(
        labels.length,
        codes.length,
        snapshot.minFreeColumn ?? 0,
    );
    const index = new Map<string, number>();
    const added: string[] = [];
    for (const column of columns) {
        const found = existing.get(column.code);
        if (found !== undefined) {
            index.set(column.code, found);
        } else {
            index.set(column.code, next);
            next += 1;
            added.push(column.code);
        }
    }
    return { index, added };
}

/** Номера строк листа по ключу (с 3-й строки). */
function rowsByKey(keys: KpiSheetSnapshot['keys']): Map<string, number[]> {
    const rows = new Map<string, number[]>();
    keys.forEach((row, position) => {
        const key = textOf(row[0]);
        if (!key) return;
        rows.set(key, [
            ...(rows.get(key) ?? []),
            position + KPI_SHEET_ROWS.firstData,
        ]);
    });
    return rows;
}

/** Значения строки шириной `width` (null — чужая колонка). */
function rowValues(
    row: KpiSheetRow,
    columns: readonly KpiSheetColumn[],
    index: ReadonlyMap<string, number>,
    width: number,
): GoogleCellValue[] {
    const values: GoogleCellValue[] = Array.from({ length: width }, () => null);
    const fixed: Record<string, GoogleCellValue> = {
        [KPI_SHEET_FIXED_COLUMN.key.code]: kpiSheetRowKey(row.day, row.userId),
        [KPI_SHEET_FIXED_COLUMN.day.code]: googleSerialDay(row.day),
        [KPI_SHEET_FIXED_COLUMN.manager.code]: row.userName,
    };
    for (const column of columns) {
        const position = index.get(column.code);
        if (position === undefined) continue;
        values[position] =
            fixed[column.code] ?? row.cells.get(column.code) ?? '';
    }
    return values;
}

/**
 * План записи таблицы на лист. Шапка есть, а в A2 не код ключа (колонку
 * ключей сдвинули) — ошибка раскладки: писать по чужим колонкам нельзя.
 */
export function planKpiSheetWrite(
    snapshot: KpiSheetSnapshot,
    table: KpiSheetTable,
): KpiSheetWritePlan {
    const codesRow = snapshot.header[1] ?? [];
    if (
        hasHeader(snapshot.header) &&
        textOf(codesRow[0]) !== KPI_SHEET_FIXED_COLUMN.key.code
    ) {
        throw new KpiSheetError(
            KPI_SHEET_ERROR.layoutBroken,
            `В ячейке A${KPI_SHEET_ROWS.codes} нашего листа не код ключа строки — колонку ключей сдвинули`,
        );
    }
    const columns = ourColumns(table);
    const { index, added } = placeColumns(
        hasHeader(snapshot.header) ? snapshot : { header: [], keys: [] },
        columns,
    );
    const width = Math.max(...index.values()) + 1;
    const labels: GoogleCellValue[] = Array.from({ length: width }, () => null);
    const codes: GoogleCellValue[] = Array.from({ length: width }, () => null);
    for (const column of columns) {
        const position = index.get(column.code) ?? 0;
        labels[position] = column.title;
        codes[position] = column.code;
    }
    const sheetRows = rowsByKey(snapshot.keys);
    const unique = new Map<string, KpiSheetRow>();
    for (const row of table.rows) {
        unique.set(kpiSheetRowKey(row.day, row.userId), row);
    }
    const plan: KpiSheetWritePlan = {
        columnIndex: index,
        addedCodes: added,
        width,
        labels,
        codes,
        updates: [],
        appends: [],
        byDay: new Map(),
        updated: 0,
        appended: 0,
    };
    for (const [key, row] of unique) {
        const values = rowValues(row, columns, index, width);
        const counts = plan.byDay.get(row.day) ?? { updated: 0, appended: 0 };
        const existing = sheetRows.get(key);
        if (existing) {
            for (const number of existing) {
                plan.updates.push({ row: number, values });
            }
            counts.updated += 1;
            plan.updated += 1;
        } else {
            plan.appends.push({ day: row.day, values });
            counts.appended += 1;
            plan.appended += 1;
        }
        plan.byDay.set(row.day, counts);
    }
    return plan;
}
