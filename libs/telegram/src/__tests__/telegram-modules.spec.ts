import { Injectable, Module, Optional } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { TelegramController } from '../telegram.controller';
import { TelegramModule } from '../telegram.module';
import { TelegramSenderModule } from '../telegram-sender.module';
import { TelegramService } from '../telegram.service';

/** Как логгер: отправитель необязателен, модуль Telegram не импортирован. */
@Injectable()
class AlertConsumer {
    constructor(@Optional() readonly telegram?: TelegramService) {}
}

@Module({ providers: [AlertConsumer] })
class AlertConsumerModule {}

const compile = async (
    telegramModule: typeof TelegramModule | typeof TelegramSenderModule,
) => {
    const moduleRef = await Test.createTestingModule({
        imports: [telegramModule, AlertConsumerModule],
    }).compile();
    const modules = [...moduleRef.get(ModulesContainer).values()];
    return {
        consumer: moduleRef.get(AlertConsumer, { strict: false }),
        service: moduleRef.get(TelegramService, { strict: false }),
        controllers: modules
            .flatMap(module => [...module.controllers.values()])
            .map((wrapper): unknown => wrapper.metatype),
    };
};

describe('Модули Telegram: отправитель и ручка', () => {
    it('TelegramModule: ручка /telegram и отправитель для всего приложения', async () => {
        const { consumer, service, controllers } =
            await compile(TelegramModule);

        expect(controllers).toEqual([TelegramController]);
        expect(service).toBeInstanceOf(TelegramService);
        expect(consumer.telegram).toBe(service);
    });

    it('TelegramSenderModule: тот же отправитель, ручек нет', async () => {
        const { consumer, service, controllers } =
            await compile(TelegramSenderModule);

        expect(controllers).toEqual([]);
        expect(service).toBeInstanceOf(TelegramService);
        expect(consumer.telegram).toBe(service);
    });
});
