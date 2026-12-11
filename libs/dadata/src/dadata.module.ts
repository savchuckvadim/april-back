import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DadataClient } from './dadata.client';
import { DadataHttpTransport } from './dadata-http.transport';
import { DadataSettingsService } from './dadata-settings.service';

/**
 * Клиент DaData (@lib/dadata). Только сервисы, без контроллеров. Ключ —
 * настройки вендора (VENDOR_SETTINGS_READER даёт глобальный
 * VendorSettingsModule приложения; без него — env).
 */
@Module({
    imports: [HttpModule, ConfigModule],
    providers: [DadataSettingsService, DadataHttpTransport, DadataClient],
    exports: [DadataClient],
})
export class DadataModule {}
