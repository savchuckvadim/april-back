import {
    GOOGLE_SHEETS_ERROR,
    GOOGLE_VALUE_INPUT_OPTION,
    GOOGLE_VALUE_RENDER_OPTION,
} from '../constants/google-sheets.const';
import { GoogleSheetsError } from '../lib/google-sheets.error';
import type {
    GoogleBatchGetValuesResponse,
    GoogleBatchUpdateResponse,
    GoogleBatchUpdateValuesResponse,
    GoogleSheetProperties,
    GoogleSheetsCallStats,
    GoogleSheetsRequest,
    GoogleSpreadsheetMeta,
    GoogleValueRange,
    GoogleValueRangeWrite,
} from '../types/google-sheets-api.type';
import type { GoogleSheetsHttpService } from './google-sheets-http.service';

/** Маска «название файла, свойства и метки листов» для spreadsheets.get. */
export const GOOGLE_SPREADSHEET_SHEETS_FIELDS =
    'properties.title,sheets(properties(sheetId,title,index,gridProperties),developerMetadata(metadataKey,metadataValue))';

/** Ответ 2xx не той формы — прокси или сеть подменили ответ (transport#0). */
const badResponse = (what: string, detail: string): GoogleSheetsError =>
    new GoogleSheetsError(
        GOOGLE_SHEETS_ERROR.badResponse,
        `Google Sheets ${what}: ответ не той формы — ${detail}`,
    );

/**
 * Операция с ОДНОЙ таблицей: методы Sheets API и счётчики запросов этой
 * операции (`stats` — в журнал и админку). Не Injectable: создаётся на
 * операцию (`GoogleSheetsClient.open`). Диапазоны идут в query или теле,
 * не в пути адреса; новые строки дописываются `appendCells` в
 * `batchUpdate` (вставка после последней строки с данными — как
 * values:append c INSERT_ROWS, но без диапазона в пути). Форма ответов
 * проверяется: пустой или чужой ответ не принимается за «листа нет» или
 * «ключей нет» (иначе строки задвоились бы).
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

    /** spreadsheets.get с маской листов (без содержимого ячеек). */
    async getSpreadsheet(): Promise<GoogleSpreadsheetMeta> {
        const what = 'чтение свойств файла';
        const meta = (await this.http.request(
            {
                spreadsheetId: this.spreadsheetId,
                method: 'GET',
                suffix: '',
                query: { fields: GOOGLE_SPREADSHEET_SHEETS_FIELDS },
                idempotent: true,
                what,
            },
            this.stats,
        )) as GoogleSpreadsheetMeta;
        if (!Array.isArray(meta.sheets)) {
            throw badResponse(what, 'нет списка листов');
        }
        return meta;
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
    ): Promise<GoogleSheetProperties> {
        const what = 'создание листа';
        const response = await this.batchUpdate(
            [{ addSheet: { properties } }, ...extra],
            what,
        );
        const created = response.replies?.[0]?.addSheet?.properties;
        if (!created || typeof created.sheetId !== 'number') {
            throw badResponse(what, 'нет свойств созданного листа');
        }
        return created;
    }

    /** values:batchGet без форматирования; ответы — в порядке диапазонов. */
    async batchGetValues(
        ranges: readonly string[],
    ): Promise<GoogleValueRange[]> {
        const what = 'чтение значений';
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
                what,
            },
            this.stats,
        )) as GoogleBatchGetValuesResponse;
        const valueRanges = response.valueRanges;
        if (
            !Array.isArray(valueRanges) ||
            valueRanges.length !== ranges.length
        ) {
            throw badResponse(
                what,
                `диапазонов ${Array.isArray(valueRanges) ? valueRanges.length : 'нет'} из ${ranges.length}`,
            );
        }
        return valueRanges;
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
