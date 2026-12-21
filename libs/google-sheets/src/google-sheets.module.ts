import { Module } from '@nestjs/common';
import { EgressProxyModule } from '@lib/egress-proxy';
import { GoogleAccessTokenService } from './services/google-access-token.service';
import { GoogleServiceAccountKeyReader } from './services/google-service-account-key.reader';
import { GoogleSheetsHttpService } from './services/google-sheets-http.service';
import { GoogleSheetsRateLimiter } from './services/google-sheets-rate-limiter.service';
import { GoogleSheetsClient } from './services/google-sheets.client';

/**
 * Транспорт Google Sheets API (@lib/google-sheets): ключ служебной учётной
 * записи, токен, повторы, ограничитель частоты, методы таблиц. Только
 * сервисы, без контроллеров; о KPI не знает. Не глобальный — импортирует
 * тот, кто пишет в таблицы. Запросы — через `EgressProxyService` (прокси
 * включается списком хостов в админке, без правки кода); настройки
 * прокси из админки читает `VENDOR_SETTINGS_READER` приложения.
 */
@Module({
    imports: [EgressProxyModule],
    providers: [
        GoogleServiceAccountKeyReader,
        GoogleAccessTokenService,
        GoogleSheetsRateLimiter,
        GoogleSheetsHttpService,
        GoogleSheetsClient,
    ],
    exports: [GoogleSheetsClient],
})
export class GoogleSheetsModule {}
