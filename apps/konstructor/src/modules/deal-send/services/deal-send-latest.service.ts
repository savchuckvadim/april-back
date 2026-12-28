import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import {
    DEAL_SEND_LATEST_TTL_SEC,
    describeDealSendError,
} from '../lib/deal-send-job.options';

/**
 * Последнее сохранение: пишет только оно. Более старое задание (повтор после
 * паузы, параллельный воркер) новых данных не перетирает.
 *
 * Redis недоступен — пишем без отметки: запись важнее порядка.
 */
@Injectable()
export class DealSendLatestService {
    private readonly logger = new Logger(DealSendLatestService.name);

    constructor(private readonly redisService: RedisService) {}

    /** Это сохранение — последнее по ключу. */
    async mark(key: string, operationId: string): Promise<void> {
        try {
            await this.redisService
                .getClient()
                .set(key, operationId, 'EX', DEAL_SEND_LATEST_TTL_SEC);
        } catch (error) {
            this.logger.warn(
                `Последнее сохранение не отмечено (${key}) — ${describeDealSendError(error)}`,
            );
        }
    }

    /** По этому ключу есть более позднее сохранение. */
    async isSuperseded(key: string, operationId: string): Promise<boolean> {
        try {
            const latest = await this.redisService.getClient().get(key);
            return Boolean(latest) && latest !== operationId;
        } catch (error) {
            this.logger.warn(
                `Последнее сохранение не проверить (${key}), пишем — ${describeDealSendError(error)}`,
            );
            return false;
        }
    }
}
