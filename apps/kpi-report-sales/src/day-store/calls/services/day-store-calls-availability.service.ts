import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import {
    DAY_STORE_CALLS_UNAVAILABLE_PREFIX,
    DAY_STORE_CALLS_UNAVAILABLE_TTL_MS,
    DAY_STORE_LOG_TAG,
} from '../../constants/day-store.const';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../../lib/day-store-sync.types';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Отметка «звонки недоступны» портала в Redis на сутки: телефония
 * отказала (нет прав или тарифа) — загрузки звонков хранилища в это время
 * не идут (одна строка журнала на попытку), Битрикс не спрашиваем, и
 * тревога ядра об отказе — не чаще раза в сутки на портал. Сбой Redis —
 * «отметки нет» (грузим как обычно).
 */
@Injectable()
export class DayStoreCallsAvailabilityService {
    private readonly logger = new Logger(DayStoreCallsAvailabilityService.name);

    constructor(private readonly redisService: RedisService) {}

    /** Отметка стоит — строка журнала и true (звонки не грузим). */
    async skipped(domain: string, what: string): Promise<boolean> {
        try {
            const exists = await this.redisService
                .getClient()
                .exists(this.key(domain));
            if (exists !== 1) return false;
        } catch (error) {
            this.logger.warn(
                `${DAY_STORE_LOG_TAG} ${domain}: отметка «звонки недоступны» не прочитана — ${messageOf(error)}`,
            );
            return false;
        }
        this.logger.log(
            `${DAY_STORE_LOG_TAG} ${domain} ${what}: телефония недоступна порталу (отметка на сутки) — не читаем`,
        );
        return true;
    }

    /** Итоги загрузки: есть «недоступно» — отметка на сутки. */
    async noteResults(
        domain: string,
        results: readonly DayStoreDayResult[],
    ): Promise<void> {
        const unavailable = results.some(
            result => result.outcome === DAY_STORE_SYNC_OUTCOME.unavailable,
        );
        if (!unavailable) return;
        await this.redisService
            .getClient()
            .set(
                this.key(domain),
                '1',
                'PX',
                DAY_STORE_CALLS_UNAVAILABLE_TTL_MS,
            )
            .catch((error: unknown) =>
                this.logger.warn(
                    `${DAY_STORE_LOG_TAG} ${domain}: отметка «звонки недоступны» не поставлена — ${messageOf(error)}`,
                ),
            );
    }

    private key(domain: string): string {
        return `${DAY_STORE_CALLS_UNAVAILABLE_PREFIX}:${domain}`;
    }
}
