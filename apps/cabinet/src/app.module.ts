import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from '@lib/logger';
import { MetricsModule } from '@lib/metrics';
import { PrismaModule } from '@/core/prisma/prisma.module';
import { GlobalExceptionFilter, HealthModule } from '@/core';
import { CabinetApiModule, CabinetMailTransportModule } from '@lib/cabinet';
import { VendorSettingsModule } from '@lib/portal-lib/store/vendor-settings/vendor-settings.module';
import { TelegramSenderModule } from '@lib/telegram';
import { AiSettingsModule } from './ai-settings/ai-settings.module';

/**
 * Корневой модуль приложения cabinet — кабинет клиента (@lib/cabinet): вход с
 * сайта, порталы и участники, доступ из фрейма Битрикс24, привязка Telegram,
 * подключение портала и его ключи. До переключения адреса те же ручки
 * `/api/cabinet/*` отдаёт и apps/pbx.
 *
 * Чужих ручек здесь нет: полный список адресов закреплён в
 * __tests__/app-api-surface.spec.ts.
 */
@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            envFilePath: ['apps/cabinet/.env', '.env'],
        }),
        LoggerModule.forRoot({ appName: 'cabinet' }),
        MetricsModule.forRoot({ appName: 'cabinet' }),
        PrismaModule,
        HealthModule,
        // Тревоги логгера в Telegram — только отправитель, без ручки /telegram
        TelegramSenderModule,
        // Настройки вендора из админки (клиентский Telegram-бот, прокси за
        // рубеж) — глобальный читатель для библиотек приложения
        VendorSettingsModule,
        // Письма кабинета; без MAIL_HOST не уходят, приложение работает
        CabinetMailTransportModule.forApp(),
        CabinetApiModule,
        // Материалы AI клиента по его порталам (/ai-settings/*)
        AiSettingsModule,
    ],
    providers: [GlobalExceptionFilter],
})
export class AppModule {}
