import { Injectable, Logger } from '@nestjs/common';
import type { Job } from 'bull';
import { RedisService } from '@lib/core/redis/redis.service';
import {
    DEAL_SEND_LATEST_TTL_SEC,
    describeDealSendError,
} from '../lib/deal-send-job.options';

/** Которым по счёту оказалось сохранение сделки. */
export type DealSaveOrder =
    /** Раньше её отсюда не сохраняли. */
    | 'first'
    /** Сохраняли, но это сохранение новее. */
    | 'next'
    /** Есть сохранение новее этого. */
    | 'outdated';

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
            this.warnNotMarked(key, error);
        }
    }

    /**
     * Отметка от задания, которое узнаёт номер сделки позже, чем его поставили.
     * Сделку за это время могли открыть из CRM и сохранить: сохранение новее
     * задания остаётся последним.
     */
    async markUnlessLater(key: string, job: Job): Promise<DealSaveOrder> {
        const operationId = String(job.id);
        try {
            const redis = this.redisService.getClient();
            const claimed = await redis.set(
                key,
                operationId,
                'EX',
                DEAL_SEND_LATEST_TTL_SEC,
                'NX',
            );
            const marked = claimed === 'OK' ? null : await redis.get(key);
            if (!marked || marked === operationId) return 'first';
            const other = await job.queue.getJob(marked);
            if (other && other.timestamp > job.timestamp) return 'outdated';
        } catch (error) {
            this.warnNotMarked(key, error);
            return 'first';
        }
        await this.mark(key, operationId);
        return 'next';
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

    private warnNotMarked(key: string, error: unknown): void {
        this.logger.warn(
            `Последнее сохранение не отмечено (${key}) — ${describeDealSendError(error)}`,
        );
    }
}
