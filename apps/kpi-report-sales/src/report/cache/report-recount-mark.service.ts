import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import {
    REPORT_RECOUNT_MARK_PREFIX,
    REPORT_RECOUNT_MARK_TTL_MS,
} from '../constants/report-queue.const';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Отметка «идёт пересчёт» на ключ результата отчёта в Redis (TTL 10
 * минут): ставится, когда «Пересчитать» пришло при уже выполняющейся
 * обычной задаче; снимает её задача пересчёта. Сбой чтения — «отметки
 * нет» (как раньше: обычная задача ставится и пишет кэш).
 */
@Injectable()
export class ReportRecountMarkService {
    private readonly logger = new Logger(ReportRecountMarkService.name);

    constructor(private readonly redisService: RedisService) {}

    async mark(app: string, domain: string, resultKey: string): Promise<void> {
        await this.redisService
            .getClient()
            .set(
                this.key(app, domain, resultKey),
                '1',
                'PX',
                REPORT_RECOUNT_MARK_TTL_MS,
            );
    }

    async isMarked(
        app: string,
        domain: string,
        resultKey: string,
    ): Promise<boolean> {
        try {
            const exists = await this.redisService
                .getClient()
                .exists(this.key(app, domain, resultKey));
            return exists === 1;
        } catch (error) {
            this.logger.warn(
                `[${domain}] отметка пересчёта ${app} не прочитана — ${messageOf(error)}`,
            );
            return false;
        }
    }

    async clear(app: string, domain: string, resultKey: string): Promise<void> {
        await this.redisService
            .getClient()
            .del(this.key(app, domain, resultKey))
            .catch((error: unknown) =>
                this.logger.warn(
                    `[${domain}] отметка пересчёта ${app} не снята — ${messageOf(error)}`,
                ),
            );
    }

    private key(app: string, domain: string, resultKey: string): string {
        return `${REPORT_RECOUNT_MARK_PREFIX}:${app}:${domain}:${resultKey}`;
    }
}
