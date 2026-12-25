import { Global, Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule } from '@nestjs/config';
import { EgressProxyModule } from '@lib/egress-proxy';
import { TelegramService } from './telegram.service';

/**
 * Отправитель тревог в Telegram — только сервис, без ручек (правило
 * ai/rules/app-api-surface.md). Приложение, которому нужны тревоги, но не
 * ручка `/telegram`, подключает этот модуль; ручка — в {@link TelegramModule}.
 *
 * @Global: TelegramService должен резолвиться optional-inject-ом из
 * LoggerModule (Telegram-транспорт логгера), который этот модуль не
 * импортирует — достаточно импортировать его в любом модуле приложения.
 *
 * EgressProxyModule обязателен: api.telegram.org с российских серверов
 * доступен только через исходящий прокси. Модуль, который заводит
 * TelegramService своим провайдером (маркетплейс), обязан импортировать
 * EgressProxyModule сам — иначе приложение не поднимется, и это правильно:
 * тихая отправка мимо прокси = потерянные тревоги.
 */
@Global()
@Module({
    imports: [HttpModule, ConfigModule, EgressProxyModule],
    providers: [TelegramService],
    exports: [TelegramService],
})
export class TelegramSenderModule {}
