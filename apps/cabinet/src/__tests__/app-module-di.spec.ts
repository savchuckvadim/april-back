import { ConfigService } from '@nestjs/config';
import { GlobalExceptionFilter } from '@lib/core';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import { MailerService } from '@nestjs-modules/mailer';
import { TelegramService } from '@lib/telegram';
import { VENDOR_SETTINGS_READER } from '@lib/vendor-settings';
import { AppModule } from '../app.module';
import { AiSettingsController } from '../ai-settings/controllers/ai-settings.controller';
import { compileCabinetApp } from './cabinet-app.fixture';

/**
 * cabinet собирается целиком. Обход метаданных называет недостающую
 * зависимость по имени; сборка самим Nest добавляет то, чего обход не видит:
 * строковые токены, фабрики и экспорты модулей.
 */
describe('DI-граф приложения cabinet', () => {
    it('все зависимости во всём дереве модулей доступны', () => {
        expect(findMissingDependenciesDeep(AppModule, [ConfigService])).toEqual(
            [],
        );
    });

    it('корневой модуль поднимается, обвязка на месте', async () => {
        const app = await compileCabinetApp();

        for (const token of [
            AiSettingsController,
            GlobalExceptionFilter,
            // Письма кабинета, тревоги логгера, настройки вендора: у
            // потребителей они необязательны, без модуля пропали бы молча
            MailerService,
            TelegramService,
            VENDOR_SETTINGS_READER,
        ]) {
            expect(app.get(token, { strict: false })).toBeDefined();
        }
    });
});
