import { Logger } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import type { RedisService } from '@lib/core/redis/redis.service';
import { AlertThrottle } from '@lib/logger';
import {
    MOSCOW_OFFSET_MS,
    REQUISITES_CACHE_PREFIX,
    REQUISITES_ERROR_CODES,
    REQUISITES_ERROR_LOG_WINDOW_MS,
    REQUISITES_LIMIT_PORTAL_PER_DAY,
    REQUISITES_LIMIT_TOTAL_PER_DAY,
    REQUISITES_LIMIT_USER_PER_MINUTE,
    REQUISITES_MESSAGES,
    REQUISITES_TOTAL_NEAR_LIMIT,
} from './requisites-lookup.const';

const tooMany = (message: string): UserInputException =>
    new UserInputException(message, { code: REQUISITES_ERROR_CODES.rateLimit });

/**
 * Счётчики походов в DaData в Redis (INCR и EXPIRE, как в CabinetThrottle):
 * общий за сутки, на портал за сутки и на сотрудника за минуту. Сутки по
 * Москве: лимит DaData сбрасывается в полночь по Москве. Считаются только
 * промахи кэша. Redis недоступен: запрос не блокируем, раз в 30 минут warn.
 */
export class RequisitesLimits {
    private readonly logger = new Logger(RequisitesLimits.name);
    private readonly warnThrottle = new AlertThrottle(
        REQUISITES_ERROR_LOG_WINDOW_MS,
    );

    constructor(
        private readonly redis: RedisService | undefined,
        private readonly now: () => number = Date.now,
    ) {}

    /** Учесть поход в DaData; превышение: UserInputException с кодом лимита. */
    async consume(domain: string, userId: string | undefined): Promise<void> {
        const day = this.mskDay();
        const checks: [string, number, number, string][] = [
            [
                `min:${domain}:${userId ?? 'anon'}`,
                REQUISITES_LIMIT_USER_PER_MINUTE,
                60,
                REQUISITES_MESSAGES.tooOften,
            ],
            [
                `day:${day}:portal:${domain}`,
                REQUISITES_LIMIT_PORTAL_PER_DAY,
                this.secondsToMskMidnight(),
                REQUISITES_MESSAGES.portalLimit,
            ],
            [
                `day:${day}:total`,
                REQUISITES_LIMIT_TOTAL_PER_DAY,
                this.secondsToMskMidnight(),
                REQUISITES_MESSAGES.totalLimit,
            ],
        ];
        for (const [key, limit, ttl, message] of checks) {
            const count = await this.incr(key, ttl);
            if (count !== null && count > limit) throw tooMany(message);
        }
    }

    /** Общий суточный счётчик близок к порогу (для объяснения отказа 403). */
    async isTotalNearLimit(): Promise<boolean> {
        if (!this.redis) return false;
        try {
            const raw = await this.redis
                .getClient()
                .get(this.key(`day:${this.mskDay()}:total`));
            return Number(raw ?? 0) >= REQUISITES_TOTAL_NEAR_LIMIT;
        } catch {
            return false;
        }
    }

    private key(suffix: string): string {
        return `${REQUISITES_CACHE_PREFIX}:limit:${suffix}`;
    }

    /** null: Redis недоступен, счёт не ведётся. */
    private async incr(suffix: string, ttlSec: number): Promise<number | null> {
        if (!this.redis) return null;
        try {
            const client = this.redis.getClient();
            const key = this.key(suffix);
            const count = await client.incr(key);
            if (count === 1) await client.expire(key, ttlSec);
            return count;
        } catch (error) {
            if (this.warnThrottle.allow('redis', this.now())) {
                this.logger.warn(
                    `Счётчики лимитов недоступны, запросы не блокируются: ${error instanceof Error ? error.message : String(error)}`,
                );
            }
            return null;
        }
    }

    private mskDay(): string {
        return new Date(this.now() + MOSCOW_OFFSET_MS)
            .toISOString()
            .slice(0, 10);
    }

    /** До полуночи по Москве, с запасом в минуту. */
    private secondsToMskMidnight(): number {
        const dayMs = 24 * 60 * 60 * 1000;
        const msk = this.now() + MOSCOW_OFFSET_MS;
        return Math.ceil((dayMs - (msk % dayMs)) / 1000) + 60;
    }
}
