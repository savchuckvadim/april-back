import { Provider } from '@nestjs/common';
import { BitrixPortalLaneService } from './lane/bitrix-portal-lane.service';
import { BitrixLaneStore } from './lane/bitrix-lane.store';
import { RedisBitrixLaneStore } from './lane/redis-bitrix-lane.store';
import { BitrixApiFactoryService } from './queue/bitrix-api.factory.service';
import { BitrixRateLimiterService } from './rate-limit/bitrix-rate-limiter.service';

/**
 * Из чего собирается клиент REST Битрикса: фабрика, ограничитель запросов и
 * место фона портала. Состав один для {@link BitrixCoreModule} и
 * {@link BitrixServiceFactoryModule}. От модуля нужны RedisService и
 * TelegramService.
 */
export const BITRIX_CORE_PROVIDERS: readonly Provider[] = [
    BitrixApiFactoryService,
    BitrixRateLimiterService,
    // Место фона портала: порт хранилища — Redis.
    { provide: BitrixLaneStore, useClass: RedisBitrixLaneStore },
    BitrixPortalLaneService,
];
