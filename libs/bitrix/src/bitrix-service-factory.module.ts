import { Module } from '@nestjs/common';
import { RedisModule } from '@lib/core/redis/redis.module';
import { TelegramSenderModule } from '@lib/telegram/telegram-sender.module';
import { BitrixServiceFactory } from './bitrix-service.factory';
import { BITRIX_CORE_PROVIDERS } from './core/bitrix-core.providers';
import { ServiceClonerFactory } from './domain/service-clone.factory';

/**
 * Только фабрика клиента Битрикса ({@link BitrixServiceFactory}) — без
 * контроллеров и без портала. Для модулей, которым нужен разовый вызов
 * готовым вебхуком (проверка вебхука в кабинете клиента): PBXModule ради неё
 * привёз бы в приложение свои ручки (правило ai/rules/app-api-surface.md).
 *
 * Клиент по домену портала (ключи и модель портала из базы) — PBXService из
 * PBXModule. Авторизация по TOKEN работает, только если приложение подключило
 * BitrixAuthModule (порт BITRIX_TOKEN_PROVIDER).
 */
@Module({
    imports: [RedisModule, TelegramSenderModule],
    providers: [
        ...BITRIX_CORE_PROVIDERS,
        ServiceClonerFactory,
        BitrixServiceFactory,
    ],
    exports: [BitrixServiceFactory],
})
export class BitrixServiceFactoryModule {}
