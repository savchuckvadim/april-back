// src/core/redis/redis.service.ts
import { Injectable, OnModuleDestroy, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { ConfigService } from '@nestjs/config';
import { createRedisOptions } from './redis.config';
import { registerCronClaimRedis } from '../schedule/cron-run-claim';
import {
    type CatalogVersionRedisSource,
    registerCatalogVersionRedis,
    unregisterCatalogVersionRedis,
} from '../catalog-version/catalog-version';

@Injectable()
export class RedisService implements OnModuleDestroy {
    private readonly logger = new Logger(RedisService.name);
    private client: Redis;
    /** Клиент для версии каталога: снимается при закрытии, чтобы повторы не стучались */
    private readonly catalogVersionSource: CatalogVersionRedisSource = () =>
        this.client;

    constructor(private readonly configService: ConfigService) {
        this.logger.log('Создание Redis клиента...');

        // Один Redis (REDIS_URL / REDIS_HOST) или через Sentinel (REDIS_SENTINELS) — см. redis.config
        const settings = createRedisOptions(this.configService);
        this.logger.log(`Подключение: ${settings.description}`);

        const options = {
            ...settings.options,
            retryStrategy: (times: number) => {
                const delay = Math.min(times * 50, 2000);
                this.logger.log(
                    `Повторная попытка подключения к Redis через ${delay}ms...`,
                );
                return delay;
            },
        };
        this.client = settings.url
            ? new Redis(settings.url, options)
            : new Redis(options);
        this.client.on('connect', () => {
            this.logger.log('Redis подключён ✅');
        });

        this.client.on('error', err => {
            this.logger.error('Redis ошибка ❌: ' + err.message);
        });

        this.client.on('end', () => {
            this.logger.warn('Redis отключён 🛑');
        });

        // Кроны под @CronOncePerCluster берут запуск через этот клиент (DI им недоступен)
        registerCronClaimRedis(() => this.client);
        // Prisma-расширение версии каталога поднимает её через этот клиент (DI ему недоступен)
        registerCatalogVersionRedis(this.catalogVersionSource);
    }

    getClient(): Redis {
        this.logger.debug('Redis клиент запрошен через getClient()');
        return this.client;
    }

    async onModuleDestroy() {
        this.logger.warn('Redis клиент закрывается через onModuleDestroy...');
        // Отложенные подъёмы версии каталога после закрытия в Redis не стучатся
        unregisterCatalogVersionRedis(this.catalogVersionSource);
        await this.client.quit();
    }
}
