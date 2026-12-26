import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MailSender } from './mail-sender';
import { MailSettingsService } from './mail-settings.service';

/**
 * Исходящая почта: настройки и отправитель, без ручек. Настройки из админки
 * даёт глобальный VendorSettingsModule приложения; без него действует
 * окружение.
 */
@Module({
    imports: [ConfigModule],
    providers: [MailSettingsService, MailSender],
    exports: [MailSettingsService, MailSender],
})
export class MailModule {}
