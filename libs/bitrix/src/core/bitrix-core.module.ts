// src/modules/bitrix/core/bitrix-core.module.ts
import { Module } from '@nestjs/common';

import { RedisModule } from 'src/core/redis/redis.module';
import { TelegramModule } from '@lib/telegram/telegram.module';
import { HttpModule } from '@nestjs/axios';
import { BitrixApiFactoryService } from './queue/bitrix-api.factory.service';
import { BitrixRateLimiterService } from './rate-limit/bitrix-rate-limiter.service';
import { BitrixPortalLaneService } from './lane/bitrix-portal-lane.service';
import { BitrixLaneStore } from './lane/bitrix-lane.store';
import { RedisBitrixLaneStore } from './lane/redis-bitrix-lane.store';

@Module({
    imports: [
        // PortalModule,
        RedisModule,
        TelegramModule,
        HttpModule,
        // BitrixSetupAppModule,
    ],
    providers: [
        BitrixApiFactoryService,
        BitrixRateLimiterService,
        // Место фона портала: порт хранилища — Redis.
        { provide: BitrixLaneStore, useClass: RedisBitrixLaneStore },
        BitrixPortalLaneService,
    ],
    exports: [BitrixApiFactoryService],
    //     // {
    //     //     provide: BitrixAuthService,
    //     //     useFactory: (http: HttpService, bitrixAppService: BitrixAppService, bitrixTokenService: BitrixTokenService) => {
    //     //         return new BitrixAuthService(http, bitrixAppService, bitrixTokenService);
    //     //     },
    //     //     inject: [HttpService, BitrixAppService
    // providers: [
    //     // BitrixRequestApiService, // для HTTP
    //     BitrixApiFactoryService, // для очередей
    //     // BitrixAuthService, // для auth по токену
    //     // forwardRef(() => BitrixApiFactoryService), BitrixTokenService],
    //     // },

    // ],
    // exports: [
    //     // BitrixRequestApiService,
    //     BitrixApiFactoryService
    // ],
})
export class BitrixCoreModule {}

// В HTTP В любом Controller или Service просто инжектируешь bitrixApi: BitrixApiService — он уже готов.
// В очередях BitrixContext
