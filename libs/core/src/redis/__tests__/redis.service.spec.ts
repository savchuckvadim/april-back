import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
    bumpCatalogVersion,
    CATALOG_VERSION_KEY,
    CATALOG_VERSION_REBUMP_MS,
    registerCatalogVersionRedis,
} from '../../catalog-version/catalog-version';
import { RedisService } from '../redis.service';

/**
 * RedisService отдаёт свой клиент версии каталога (Prisma-расширению DI
 * недоступен) и снимает его при закрытии: отложенные подъёмы версии после
 * закрытия в Redis не стучатся. Настоящий ioredis подменён — сети нет.
 */

interface FakeClient {
    status: string;
    set: jest.Mock;
    on: jest.Mock;
    quit: jest.Mock;
}

jest.mock('ioredis', () => {
    class FakeRedis {
        static instances: FakeRedis[] = [];
        status = 'ready';
        set = jest.fn().mockResolvedValue('OK');
        get = jest.fn().mockResolvedValue(null);
        on = jest.fn();
        quit = jest.fn().mockResolvedValue('OK');
        constructor() {
            FakeRedis.instances.push(this);
        }
    }
    return { __esModule: true, default: FakeRedis };
});

const createdClients = (): FakeClient[] =>
    jest.requireMock<{ default: { instances: FakeClient[] } }>('ioredis')
        .default.instances;

const config = { get: () => undefined } as unknown as ConfigService;

describe('RedisService: клиент версии каталога', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        registerCatalogVersionRedis(null);
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });

    afterEach(() => {
        registerCatalogVersionRedis(null);
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('при создании регистрирует клиент: подъём версии идёт в него', async () => {
        new RedisService(config);
        const client = createdClients().at(-1);

        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(0);

        expect(client?.set).toHaveBeenCalledWith(
            CATALOG_VERSION_KEY,
            expect.any(String),
            'EX',
            expect.any(Number),
        );
    });

    it('при закрытии снимает клиент: отложенный повтор и новые подъёмы не стучатся', async () => {
        const service = new RedisService(config);
        const client = createdClients().at(-1);

        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(0);
        expect(jest.getTimerCount()).toBe(1);

        await service.onModuleDestroy();

        expect(client?.quit).toHaveBeenCalledTimes(1);
        expect(jest.getTimerCount()).toBe(0);
        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(CATALOG_VERSION_REBUMP_MS * 3);
        expect(client?.set).toHaveBeenCalledTimes(1);
    });

    it('закрытие старого экземпляра не снимает клиент нового', async () => {
        const first = new RedisService(config);
        new RedisService(config);
        const second = createdClients().at(-1);

        await first.onModuleDestroy();
        bumpCatalogVersion();
        await jest.advanceTimersByTimeAsync(0);

        expect(second?.set).toHaveBeenCalledTimes(1);
    });
});
