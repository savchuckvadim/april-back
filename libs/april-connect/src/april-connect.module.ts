import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AprilConnectHttpTransport } from './april-connect-http.transport';
import { AprilConnectSettingsService } from './april-connect-settings.service';
import { PayLinksClient } from './pay-links.client';

/**
 * Клиент сервера оплат СБП april-garant.ru (@lib/april-connect). Только
 * сервисы, без контроллеров. Адрес и ключ — настройки вендора
 * (VENDOR_SETTINGS_READER даёт глобальный VendorSettingsModule приложения;
 * без него — env).
 */
@Module({
    imports: [HttpModule, ConfigModule],
    providers: [
        AprilConnectSettingsService,
        AprilConnectHttpTransport,
        PayLinksClient,
    ],
    exports: [PayLinksClient],
})
export class AprilConnectModule {}
