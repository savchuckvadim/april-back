import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AprilConnectHttpTransport } from './april-connect-http.transport';
import { AprilConnectSettingsService } from './april-connect-settings.service';
import { AprilConnectHealthClient } from './health.client';
import { PayLinksClient } from './pay-links.client';

/**
 * Клиент сервера оплат СБП april-garant.ru (@lib/april-connect): ссылки на
 * оплату и проверка здоровья сервера. Только сервисы, без контроллеров.
 * Адрес и ключ — настройки вендора (VENDOR_SETTINGS_READER даёт глобальный
 * VendorSettingsModule приложения; без него — env).
 */
@Module({
    imports: [HttpModule, ConfigModule],
    providers: [
        AprilConnectSettingsService,
        AprilConnectHttpTransport,
        PayLinksClient,
        AprilConnectHealthClient,
    ],
    exports: [PayLinksClient, AprilConnectHealthClient],
})
export class AprilConnectModule {}
