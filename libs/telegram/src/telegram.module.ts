import { Global, Module } from '@nestjs/common';
import { TelegramController } from './telegram.controller';
import { TelegramSenderModule } from './telegram-sender.module';

/**
 * Единственный Telegram-отправитель монорепо вместе с публичной ручкой
 * `/telegram`. Сам отправитель — в {@link TelegramSenderModule} (тоже
 * @Global): кому ручка не нужна, подключает его.
 */
@Global()
@Module({
    imports: [TelegramSenderModule],
    controllers: [TelegramController],
    exports: [TelegramSenderModule],
})
export class TelegramModule {}
