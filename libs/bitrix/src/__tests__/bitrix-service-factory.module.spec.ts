import { ConfigModule } from '@nestjs/config';
import { ModulesContainer } from '@nestjs/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { RedisService } from '@lib/core/redis/redis.service';
import { BitrixService } from '../bitrix.service';
import { BitrixServiceFactory, BxAuthType } from '../bitrix-service.factory';
import { BitrixServiceFactoryModule } from '../bitrix-service-factory.module';

const CREDENTIALS = { domain: 'client.bitrix24.ru', key: '1/key' };

/**
 * Модуль собирается сам, без PBXModule: приложению хватает глобальных
 * настроек. Redis подменён — соединений нет, запросов к порталу тоже.
 */
describe('BitrixServiceFactoryModule', () => {
    let moduleRef: TestingModule;

    beforeAll(async () => {
        moduleRef = await Test.createTestingModule({
            imports: [
                ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
                BitrixServiceFactoryModule,
            ],
        })
            .overrideProvider(RedisService)
            .useValue({ getClient: () => ({}) })
            .compile();
    });

    const factory = (): BitrixServiceFactory =>
        moduleRef.get(BitrixServiceFactory, { strict: false });

    it('создаёт клиент по вебхуку — свой на каждый вызов', async () => {
        const first = await factory().create(CREDENTIALS, BxAuthType.HOOK);
        const second = await factory().create(CREDENTIALS, BxAuthType.HOOK);

        expect(first).toBeInstanceOf(BitrixService);
        expect(second).not.toBe(first);
    });

    it('авторизация по TOKEN без поставщика токена — понятная ошибка', async () => {
        await expect(
            factory().create(CREDENTIALS, BxAuthType.TOKEN),
        ).rejects.toThrow('BITRIX_TOKEN_PROVIDER');
    });

    it('не приносит в приложение ни одной ручки', () => {
        const controllers = [
            ...moduleRef.get(ModulesContainer).values(),
        ].flatMap(module => [...module.controllers.values()]);

        expect(controllers).toEqual([]);
    });
});
