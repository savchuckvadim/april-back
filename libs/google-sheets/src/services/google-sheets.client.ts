import { Injectable } from '@nestjs/common';
import type { GoogleServiceAccountInfo } from '../types/google-service-account-key.type';
import { GoogleServiceAccountKeyReader } from './google-service-account-key.reader';
import { GoogleSheetsHttpService } from './google-sheets-http.service';
import { GoogleSpreadsheetSession } from './google-spreadsheet.session';

/**
 * Точка входа транспорта Google Sheets: операция с таблицей
 * (`open(spreadsheetId)` — свои счётчики запросов), сведения о ключе для
 * админки и признак «через прокси». Без состояния на портал: таблица —
 * параметр операции, ключ один на сервер.
 */
@Injectable()
export class GoogleSheetsClient {
    constructor(
        private readonly http: GoogleSheetsHttpService,
        private readonly keys: GoogleServiceAccountKeyReader,
    ) {}

    open(spreadsheetId: string): GoogleSpreadsheetSession {
        return new GoogleSpreadsheetSession(this.http, spreadsheetId);
    }

    /** Есть ли ключ на сервере и адрес служебной учётной записи. */
    serviceAccount(): Promise<GoogleServiceAccountInfo> {
        return this.keys.info();
    }

    /** Пойдут ли запросы к Sheets API через исходящий прокси. */
    viaProxy(): boolean {
        return this.http.viaProxy();
    }
}
