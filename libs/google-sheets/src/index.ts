/**
 * Публичный API транспорта Google Sheets (@lib/google-sheets): модуль,
 * клиент и операция с таблицей, ошибки с кодами причин, A1-нотация,
 * типы подмножества Sheets API. Ключ, токен и HTTP — внутренние.
 */
export * from './google-sheets.module';
export * from './constants/google-sheets.const';
export * from './services/google-sheets.client';
export * from './services/google-spreadsheet.session';
export * from './types/google-sheets-api.type';
export type { GoogleServiceAccountInfo } from './types/google-service-account-key.type';
export {
    GoogleSheetsError,
    isGoogleSheetsError,
} from './lib/google-sheets.error';
export {
    a1Block,
    a1ColumnFrom,
    a1ColumnsFrom,
    a1RowSpan,
    a1Rows,
    columnLetter,
    quoteSheetName,
} from './lib/a1-notation.util';
