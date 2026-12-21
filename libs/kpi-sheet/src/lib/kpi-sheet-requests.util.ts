/**
 * Запросы `spreadsheets.batchUpdate` для нашего листа (чистые функции):
 * оформление нового листа, метка «лист наш», шапка по отрезкам наших
 * колонок (чужие ячейки шапки не трогаются), формат колонки «Дата».
 */
import type { GoogleCellValue, GoogleSheetsRequest } from '@lib/google-sheets';
import {
    KPI_SHEET_DATE_FORMAT,
    KPI_SHEET_FIELDS,
    KPI_SHEET_FIXED_COLUMN,
    KPI_SHEET_FIXED_COLUMNS,
    KPI_SHEET_ROWS,
    KPI_SHEET_TAB_MARKER_KEY,
} from '../constants/kpi-sheet.const';

/** Индекс постоянной колонки (с 0) в порядке постоянных колонок. */
const fixedIndex = (code: string): number =>
    KPI_SHEET_FIXED_COLUMNS.findIndex(column => column.code === code);

/** Метка «лист пишет портал owner» на листе. */
export function markerRequest(
    sheetId: number,
    owner: string,
): GoogleSheetsRequest {
    return {
        createDeveloperMetadata: {
            developerMetadata: {
                metadataKey: KPI_SHEET_TAB_MARKER_KEY,
                metadataValue: owner,
                location: { sheetId },
                visibility: 'DOCUMENT',
            },
        },
    };
}

/** Формат даты на колонке «Дата» со строки данных и до конца листа. */
export function dateFormatRequest(
    sheetId: number,
    dayColumn: number,
): GoogleSheetsRequest {
    return {
        repeatCell: {
            range: {
                sheetId,
                startRowIndex: KPI_SHEET_ROWS.firstData - 1,
                startColumnIndex: dayColumn,
                endColumnIndex: dayColumn + 1,
            },
            cell: {
                userEnteredFormat: {
                    numberFormat: { ...KPI_SHEET_DATE_FORMAT },
                },
            },
            fields: KPI_SHEET_FIELDS.numberFormat,
        },
    };
}

/**
 * Шапка (строки 1–2: подписи и коды) отрезками подряд идущих НАШИХ колонок
 * — null (чужая колонка) не попадает ни в один отрезок: пустая ячейка с
 * маской `userEnteredValue` очистила бы чужое.
 */
export function headerRequests(
    sheetId: number,
    labels: readonly GoogleCellValue[],
    codes: readonly GoogleCellValue[],
): GoogleSheetsRequest[] {
    const requests: GoogleSheetsRequest[] = [];
    let start = -1;
    const flush = (end: number): void => {
        if (start < 0) return;
        const from = start;
        const cells = (row: readonly GoogleCellValue[]) =>
            row.slice(from, end).map(value => ({
                userEnteredValue: { stringValue: String(value ?? '') },
            }));
        requests.push({
            updateCells: {
                start: {
                    sheetId,
                    rowIndex: KPI_SHEET_ROWS.labels - 1,
                    columnIndex: from,
                },
                rows: [{ values: cells(labels) }, { values: cells(codes) }],
                fields: KPI_SHEET_FIELDS.value,
            },
        });
        start = -1;
    };
    codes.forEach((code, index) => {
        if (code === null) flush(index);
        else if (start < 0) start = index;
    });
    flush(codes.length);
    return requests;
}

/**
 * Оформление НОВОГО листа (тем же batchUpdate, что и создание — всё или
 * ничего; у существующего листа оформление больше не трогаем): метка
 * портала, шапка постоянных колонок, перенос слов в подписях, строка кодов
 * и колонка ключей скрыты, у колонки «Дата» формат даты. Закрепление строк
 * 1–2 и колонок A–C — в свойствах сетки при создании.
 */
export function newTabRequests(
    sheetId: number,
    owner: string,
): GoogleSheetsRequest[] {
    const hide = (
        dimension: 'ROWS' | 'COLUMNS',
        start: number,
    ): GoogleSheetsRequest => ({
        updateDimensionProperties: {
            range: {
                sheetId,
                dimension,
                startIndex: start,
                endIndex: start + 1,
            },
            properties: { hiddenByUser: true },
            fields: KPI_SHEET_FIELDS.hidden,
        },
    });
    return [
        markerRequest(sheetId, owner),
        ...headerRequests(
            sheetId,
            KPI_SHEET_FIXED_COLUMNS.map(column => column.title),
            KPI_SHEET_FIXED_COLUMNS.map(column => column.code),
        ),
        {
            repeatCell: {
                range: {
                    sheetId,
                    startRowIndex: KPI_SHEET_ROWS.labels - 1,
                    endRowIndex: KPI_SHEET_ROWS.labels,
                },
                cell: { userEnteredFormat: { wrapStrategy: 'WRAP' } },
                fields: KPI_SHEET_FIELDS.wrap,
            },
        },
        hide('ROWS', KPI_SHEET_ROWS.codes - 1),
        hide('COLUMNS', fixedIndex(KPI_SHEET_FIXED_COLUMN.key.code)),
        dateFormatRequest(sheetId, fixedIndex(KPI_SHEET_FIXED_COLUMN.day.code)),
    ];
}
