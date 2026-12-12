import { IMPORT_COLUMNS } from '@lib/data-import';

export const CSV_MIME_TYPE = 'text/csv; charset=utf-8';
export const IMPORT_CSV_TEMPLATE_FILE_NAME = 'shablon-zagruzki-klientov.csv';

/**
 * Разделитель «;» — его ждёт русский Excel при двойном щелчке по .csv;
 * разбор загрузки понимает и «;», и «,», и табуляцию.
 */
const CSV_SEPARATOR = ';';
/** BOM: без него Excel открывает UTF-8 как cp1251 и ломает кириллицу. */
const UTF8_BOM = '﻿';
const CSV_LINE_BREAK = '\r\n';

/** Ячейка CSV по RFC 4180: в кавычки — если внутри разделитель, кавычка или перевод строки. */
export function csvCell(value: string): string {
    if (!/[";\r\n]/.test(value)) return value;
    return `"${value.replace(/"/g, '""')}"`;
}

/**
 * CSV-шаблон загрузки клиентов: строка заголовков всех колонок и строка-пример
 * — те же колонки и примеры, что в .xlsx-шаблоне (IMPORT_COLUMNS).
 */
export function buildImportCsvTemplate(): Buffer {
    const header = IMPORT_COLUMNS.map(column => csvCell(column.title));
    const example = IMPORT_COLUMNS.map(column => csvCell(column.example));
    const body = [header, example]
        .map(row => row.join(CSV_SEPARATOR))
        .join(CSV_LINE_BREAK);
    return Buffer.from(UTF8_BOM + body + CSV_LINE_BREAK, 'utf8');
}
