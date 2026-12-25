import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from '@lib/logger';
import { MetricsModule } from '@lib/metrics';
import { PrismaModule } from '@/core/prisma/prisma.module';
import { GlobalExceptionFilter, HealthModule } from '@/core';
import { BitrixAppClientModule } from './app/bitrix-app-client.module';
import { AiSettingsModule } from './ai-settings/ai-settings.module';

/**
 * Корневой модуль приложения cabinet (до 25.12.2026 — bitrix-app-client).
 *
 * Место кабинета клиента. Содержимое пока прежнее; замена на @lib/cabinet —
 * следующий шаг, вместе с ним появится имя api.cabinet.april-app.ru.
 *
 * Legacy-мир установки Bitrix24-приложения: install/reinstall токенов,
 * секреты и настройки приложений, аккаунты (Client → User → Portal →
 * bitrix_apps → bitrix_tokens), JWT-авторизация с подтверждением почты
 * (@lib/mail). Новый мир marketplace живёт отдельно в apps/pbx.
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
        BitrixAppClientModule,
        // Кабинет клиента: управление своими AI-материалами (/ai-settings/*)
        AiSettingsModule,
    ],
    providers: [GlobalExceptionFilter],
})
export class AppModule {}
