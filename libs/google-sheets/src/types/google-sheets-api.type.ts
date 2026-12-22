/**
 * Подмножество Google Sheets API v4, которым пользуемся: свойства файла и
 * листов, диапазоны значений, запросы `spreadsheets.batchUpdate`. Поля —
 * как в справочнике Google (developers.google.com/workspace/sheets/api).
 */

/** Значение ячейки при записи: null — ячейку не трогать, '' — очистить. */
export type GoogleCellValue = string | number | boolean | null;

/** Значение ячейки при чтении (UNFORMATTED_VALUE). */
export type GoogleReadValue = string | number | boolean;

/** Размер сетки листа. */
export interface GoogleGridProperties {
    rowCount?: number;
    columnCount?: number;
    frozenRowCount?: number;
    frozenColumnCount?: number;
}

/** Свойства листа. */
export interface GoogleSheetProperties {
    sheetId: number;
    title: string;
    index?: number;
    gridProperties?: GoogleGridProperties;
}

/** Метка разработчика (developerMetadata) — ключ и значение. */
export interface GoogleDeveloperMetadata {
    metadataId?: number;
    metadataKey?: string;
    metadataValue?: string;
}

/** Лист в ответе `spreadsheets.get`. */
export interface GoogleSheetMeta {
    properties: GoogleSheetProperties;
    /** Метки разработчика на листе (маска полей должна их просить). */
    developerMetadata?: GoogleDeveloperMetadata[];
}

/** Ответ `spreadsheets.get` с маской полей. */
export interface GoogleSpreadsheetMeta {
    spreadsheetId?: string;
    properties?: { title?: string };
    sheets?: GoogleSheetMeta[];
}

/** Диапазон значений (A1). */
export interface GoogleValueRange {
    range: string;
    majorDimension?: 'ROWS';
    values?: GoogleReadValue[][];
}

/** Диапазон для записи. */
export interface GoogleValueRangeWrite {
    range: string;
    values: GoogleCellValue[][];
}

/** Ответ `values:batchGet`. */
export interface GoogleBatchGetValuesResponse {
    spreadsheetId?: string;
    valueRanges?: GoogleValueRange[];
}

/** Ответ `values:batchUpdate`. */
export interface GoogleBatchUpdateValuesResponse {
    spreadsheetId?: string;
    totalUpdatedRows?: number;
    totalUpdatedCells?: number;
}

/** Диапазон сетки (индексы с 0, конец не включён). */
export interface GoogleGridRange {
    sheetId: number;
    startRowIndex?: number;
    endRowIndex?: number;
    startColumnIndex?: number;
    endColumnIndex?: number;
}

/** Формат числа ячейки (DATE — дата по шаблону). */
export interface GoogleNumberFormat {
    type: 'DATE' | 'NUMBER' | 'TEXT';
    pattern?: string;
}

/** Значение ячейки в `updateCells`/`appendCells`. */
export interface GoogleExtendedValue {
    stringValue?: string;
    numberValue?: number;
    boolValue?: boolean;
}

/** Ячейка в `updateCells`/`appendCells`. */
export interface GoogleCellData {
    userEnteredValue?: GoogleExtendedValue;
    userEnteredFormat?: {
        numberFormat?: GoogleNumberFormat;
        wrapStrategy?: 'WRAP' | 'OVERFLOW_CELL' | 'CLIP';
    };
}

/** Строка ячеек. */
export interface GoogleRowData {
    values: GoogleCellData[];
}

/** Измерение листа. */
export type GoogleDimension = 'ROWS' | 'COLUMNS';

/** Запросы `spreadsheets.batchUpdate`, которыми пользуемся. */
export type GoogleSheetsRequest =
    | {
          addSheet: {
              properties: Partial<GoogleSheetProperties> & { title: string };
          };
      }
    | {
          updateDimensionProperties: {
              range: {
                  sheetId: number;
                  dimension: GoogleDimension;
                  startIndex: number;
                  endIndex: number;
              };
              properties: { hiddenByUser: boolean };
              fields: string;
          };
      }
    | {
          repeatCell: {
              range: GoogleGridRange;
              cell: GoogleCellData;
              fields: string;
          };
      }
    | {
          updateCells: {
              start: { sheetId: number; rowIndex: number; columnIndex: number };
              rows: GoogleRowData[];
              fields: string;
          };
      }
    | {
          appendCells: {
              sheetId: number;
              rows: GoogleRowData[];
              fields: string;
          };
      }
    | {
          appendDimension: {
              sheetId: number;
              dimension: GoogleDimension;
              length: number;
          };
      }
    | {
          deleteDimension: {
              range: {
                  sheetId: number;
                  dimension: GoogleDimension;
                  startIndex: number;
                  endIndex: number;
              };
          };
      }
    | {
          createDeveloperMetadata: {
              developerMetadata: {
                  metadataKey: string;
                  metadataValue: string;
                  location: { sheetId: number };
                  visibility: 'DOCUMENT' | 'PROJECT';
              };
          };
      };

/** Ответ `spreadsheets.batchUpdate`: ответы — в порядке запросов. */
export interface GoogleBatchUpdateResponse {
    spreadsheetId?: string;
    replies?: { addSheet?: { properties?: GoogleSheetProperties } }[];
}

/** Счётчики одной операции с файлом — для журнала и админки. */
export interface GoogleSheetsCallStats {
    /** HTTP-запросов к Sheets API (с повторами). */
    requests: number;
    /** Из них повторов (429, 5xx, 401). */
    retries: number;
    /** Шли ли запросы через исходящий прокси. */
    viaProxy: boolean;
}
