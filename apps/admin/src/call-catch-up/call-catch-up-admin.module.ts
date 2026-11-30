import { Module } from '@nestjs/common';
import { RedisModule } from '@lib/core/redis/redis.module';
import { TranscriptionStoreModule } from '@lib/call-lib';
import { QueueModule } from '@lib/queue';
import { CallOperationStore } from '@lib/call-lib/call-report/call-catch-up';
import { CallCatchUpController } from './controllers/call-catch-up.controller';
import { CallRetranscribeController } from './controllers/call-retranscribe.controller';
import { CallCatchUpService } from './services/call-catch-up.service';
import { CallRetranscribeService } from './services/call-retranscribe.service';

/**
 * Догон звонков за период (`admin/call-report/catch-up`) и повторное
 * распознавание (`admin/call-report/retranscribe`) — только в apps/admin:
 * ставят задание в очередь разборов и читают состояние из Redis. Сам скан и
 * распознавание идут в воркере event-sales, где телефония, расшифровки и
 * конвейер разбора (ai/rules/app-api-surface.md, heavy-endpoint-queue.md).
 */
@Module({
    imports: [QueueModule, RedisModule, TranscriptionStoreModule],
    controllers: [CallCatchUpController, CallRetranscribeController],
    providers: [
        CallOperationStore,
        CallCatchUpService,
        CallRetranscribeService,
    ],
})
export class CallCatchUpAdminModule {}
