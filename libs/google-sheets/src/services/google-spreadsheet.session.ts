import {
    GOOGLE_VALUE_INPUT_OPTION,
    GOOGLE_VALUE_RENDER_OPTION,
} from '../constants/google-sheets.const';
import type {
    GoogleBatchGetValuesResponse,
    GoogleBatchUpdateResponse,
    GoogleBatchUpdateValuesResponse,
    GoogleRowData,
    GoogleSheetProperties,
    GoogleSheetsCallStats,
    GoogleSheetsRequest,
    GoogleSpreadsheetMeta,
    GoogleValueRange,
    GoogleValueRangeWrite,
} from '../types/google-sheets-api.type';
import type { GoogleSheetsHttpService } from './google-sheets-http.service';

/** Маска «название файла и свойства листов» для spreadsheets.get. */
export const GOOGLE_SPREADSHEET_SHEETS_FIELDS =
    'properties.title,sheets.properties(sheetId,title,index,gridProperties)';

/**
 * Операция с ОДНОЙ таблицей: методы Sheets API и счётчики запросов этой
 * операции (`stats` — в журнал и админку). Не Injectable: создаётся на
 * операцию (`GoogleSheetsClient.open`). Диапазоны идут в query или теле,
 * не в пути адреса; новые строки дописываются `appendCells` (вставка
 * строк после последней строки с данными — как values:append c
 * INSERT_ROWS, но без диапазона в пути).
 */
export class GoogleSpreadsheetSession {
    readonly stats: GoogleSheetsCallStats = {
        requests: 0,
        retries: 0,
        viaProxy: false,
    };

    constructor(
        private readonly http: GoogleSheetsHttpService,
        readonly spreadsheetId: string,
    ) {}

    /** spreadsheets.get с маской полей (без содержимого ячеек). */
    async getSpreadsheet(
        fields: string = GOOGLE_SPREADSHEET_SHEETS_FIELDS,
    ): Promise<GoogleSpreadsheetMeta> {
        return (await this.http.request(
            {
                spreadsheetId: this.spreadsheetId,
                method: 'GET',
                suffix: '',
                query: { fields },
                idempotent: true,
                what: 'чтение свойств файла',
            },
            this.stats,
        )) as GoogleSpreadsheetMeta;
    }

    /**
     * spreadsheets.batchUpdate: всё или ничего. Структурные правки не
     * идемпотентны (повтор дописал бы ещё раз) — повтор только на 429.
     */
    async batchUpdate(
        requests: readonly GoogleSheetsRequest[],
        what: string,
    ): Promise<GoogleBatchUpdateResponse> {
        return (await this.http.request(
            {
                spreadsheetId: this.spreadsheetId,
                method: 'POST',
                suffix: ':batchUpdate',
                body: { requests },
                idempotent: false,
                what,
            },
            this.stats,
        )) as GoogleBatchUpdateResponse;
    }

    /** Новый лист (и сопутствующие правки тем же запросом) → его свойства. */
    async addSheet(
        properties: Partial<GoogleSheetProperties> & { title: string },
        extra: readonly GoogleSheetsRequest[] = [],
    ): Promise<GoogleSheetProperties | null> {
        const response = await this.batchUpdate(
            [{ addSheet: { properties } }, ...extra],
            'создание листа',
        );
        return response.replies?.[0]?.addSheet?.properties ?? null;
    }

    /** Дописать строки в конец листа (после последней строки с данными). */
    async appendRows(
        sheetId: number,
        rows: readonly GoogleRowData[],
        fields: string,
        before: readonly GoogleSheetsRequest[] = [],
    ): Promise<void> {
        await this.batchUpdate(
            [
                ...before,
                ...(rows.length
                    ? [{ appendCells: { sheetId, rows: [...rows], fields } }]
                    : []),
            ],
            'дописывание строк',
        );
    }

    /** values:batchGet без форматирования; ответы — в порядке диапазонов. */
    async batchGetValues(
        ranges: readonly string[],
    ): Promise<GoogleValueRange[]> {
        const response = (await this.http.request(
            {
                spreadsheetId: this.spreadsheetId,
                method: 'GET',
                suffix: '/values:batchGet',
                query: {
                    ranges,
                    majorDimension: 'ROWS',
                    valueRenderOption: GOOGLE_VALUE_RENDER_OPTION.unformatted,
                },
                idempotent: true,
                what: 'чтение значений',
            },
            this.stats,
        )) as GoogleBatchGetValuesResponse;
        return response.valueRanges ?? [];
    }

    /** values:batchUpdate (RAW): запись по адресам — повтор безопасен. */
    async batchUpdateValues(
        data: readonly GoogleValueRangeWrite[],
    ): Promise<GoogleBatchUpdateValuesResponse> {
        return (await this.http.request(
            {
                spreadsheetId: this.spreadsheetId,
                method: 'POST',
                suffix: '/values:batchUpdate',
                body: {
                    valueInputOption: GOOGLE_VALUE_INPUT_OPTION.raw,
                    data,
                    includeValuesInResponse: false,
                },
                idempotent: true,
                what: 'запись значений',
            },
            this.stats,
        )) as GoogleBatchUpdateValuesResponse;
    }
}
