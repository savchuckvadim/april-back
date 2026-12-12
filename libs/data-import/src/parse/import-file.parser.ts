import {
    IMPORT_COLUMN_KEYS,
    ImportColumnKey,
    getImportColumn,
} from '../columns/import-column.const';
import { HeaderMatchResult, matchHeaders } from '../columns/header-match.util';
import { DataImportError } from '../shared/data-import.error';
import { cleanText } from '../shared/text.util';
import { decodeCsvBuffer } from './csv/csv-decode.util';
import { detectCsvDelimiter, parseCsv } from './csv/csv-tokenize.util';
import { SheetRow, readXlsxRows } from './xlsx/xlsx-read.util';

export const IMPORT_FILE_FORMATS = ['xlsx', 'csv'] as const;
export type ImportFileFormat = (typeof IMPORT_FILE_FORMATS)[number];

/** Лимит строк по умолчанию: больше — разбивать файл. */
export const DEFAULT_IMPORT_MAX_ROWS = 20_000;

/** Строка данных: номер как в файле и значения по колонкам импорта. */
export interface ParsedImportRow {
    rowNumber: number;
    values: Record<ImportColumnKey, string>;
}

export interface ParsedImportFile {
    format: ImportFileFormat;
    headers: HeaderMatchResult;
    rows: ParsedImportRow[];
    /**
     * Сколько строк данных с непустой ячейкой — по номеру колонки файла
     * (с 0). Нужно предпросмотру: колонка, пустая во всех строках, ничего
     * не запишет, даже если поле на портале есть.
     */
    columnFill: Readonly<Record<number, number>>;
}

export interface ParseImportFileInput {
    buffer: Buffer;
    fileName: string;
    maxRows?: number;
}

/** Формат по расширению имени; неизвестный — ошибка с подсказкой. */
export function detectImportFileFormat(fileName: string): ImportFileFormat {
    const name = fileName.toLowerCase();
    if (name.endsWith('.xlsx')) return 'xlsx';
    if (name.endsWith('.csv') || name.endsWith('.txt')) return 'csv';
    throw new DataImportError(
        'Поддерживаются файлы Excel (.xlsx) и CSV (.csv). Старый формат .xls пересохраните в Excel как .xlsx.',
    );
}

/**
 * Разбор файла импорта: первая непустая строка — заголовки, остальные —
 * данные. Пустые строки пропускаются. Нет обязательной колонки или строк
 * больше лимита — DataImportError с понятным текстом.
 */
export async function parseImportFile(
    input: ParseImportFileInput,
): Promise<ParsedImportFile> {
    const maxRows = input.maxRows ?? DEFAULT_IMPORT_MAX_ROWS;
    const format = detectImportFileFormat(input.fileName);
    const { rows, totalRows } =
        format === 'xlsx'
            ? await readXlsxRows(input.buffer, maxRows)
            : readCsvRows(input.buffer);

    if (rows.length === 0) {
        throw new DataImportError('Файл пустой: нет ни заголовков, ни данных.');
    }
    const dataRowCount = totalRows - 1;
    if (dataRowCount > maxRows) {
        throw new DataImportError(
            `В файле ${dataRowCount} строк — больше допустимых ${maxRows}. Разбейте файл на части.`,
        );
    }

    const [headerRow, ...dataRows] = rows;
    const headers = matchHeaders(headerRow.cells);
    if (headers.missingRequired.length) {
        const titles = headers.missingRequired
            .map(key => `«${getImportColumn(key).title}»`)
            .join(', ');
        throw new DataImportError(
            `Не нашли обязательную колонку ${titles}. Проверьте первую строку файла — в ней должны быть заголовки, как в шаблоне.`,
        );
    }
    if (dataRows.length === 0) {
        throw new DataImportError(
            'В файле есть заголовки, но нет ни одной строки с данными.',
        );
    }

    return {
        format,
        headers,
        rows: dataRows.map(row => toImportRow(row, headers)),
        columnFill: countColumnFill(headerRow.cells.length, dataRows),
    };
}

/** Непустые ячейки по колонкам файла. */
export function countColumnFill(
    columns: number,
    rows: readonly SheetRow[],
): Record<number, number> {
    const fill: Record<number, number> = {};
    for (let index = 0; index < columns; index++) {
        fill[index] = rows.filter(row => cleanText(row.cells[index])).length;
    }
    return fill;
}

function readCsvRows(buffer: Buffer): { rows: SheetRow[]; totalRows: number } {
    const { text } = decodeCsvBuffer(buffer);
    const rows = parseCsv(text, detectCsvDelimiter(text))
        .filter(record => record.cells.some(cell => cell.trim() !== ''))
        .map(record => ({ rowNumber: record.lineNumber, cells: record.cells }));
    return { rows, totalRows: rows.length };
}

function toImportRow(
    row: SheetRow,
    headers: HeaderMatchResult,
): ParsedImportRow {
    const values = Object.fromEntries(
        IMPORT_COLUMN_KEYS.map(key => [key, '']),
    ) as Record<ImportColumnKey, string>;

    for (const { index, key } of headers.recognized) {
        const cell = cleanText(row.cells[index]);
        if (!cell) continue;
        if (!values[key]) values[key] = cell;
        else if (getImportColumn(key).multi) values[key] += `, ${cell}`;
    }
    return { rowNumber: row.rowNumber, values };
}
