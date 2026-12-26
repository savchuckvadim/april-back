import { BullModule } from '@nestjs/bull';
import { Module } from '@nestjs/common';
import { RedisModule } from '@lib/core/redis/redis.module';
import { ConfigService } from '@nestjs/config';
import { QueueDispatcherService } from './dispatch/queue-dispatcher.service';
import { QueueConcurrencyService } from './concurrency/queue-concurrency.service';
import { QueueLaneService } from './concurrency/queue-lane.service';
import { QueueNames } from './constants/queue-names.enum';
import { strictQueueOwnerProvider } from './strict-owner/strict-queue-owner.service';
import { createRedisOptions } from '@lib/core/redis/redis.config';

@Module({
    imports: [
        BullModule.forRootAsync({
            // Один Redis или через Sentinel — те же настройки, что у RedisService (redis.config)
            useFactory: (configService: ConfigService) => {
                const settings = createRedisOptions(configService);
                return { redis: settings.url ?? settings.options };
            },
            inject: [ConfigService],
        }),
        BullModule.registerQueue(
            ...Object.values(QueueNames).map(name => ({ name })),
        ),
        RedisModule,
    ],
    providers: [
        QueueDispatcherService,
        QueueConcurrencyService,
        QueueLaneService,
        // Строгие очереди разбирает один сервер (флаг STRICT_QUEUE_OWNER)
        strictQueueOwnerProvider,
    ],
    exports: [
        QueueDispatcherService,
        QueueConcurrencyService,
        QueueLaneService,
        BullModule,
    ],
})
export class QueueModule {}
