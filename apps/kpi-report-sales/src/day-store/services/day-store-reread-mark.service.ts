import { Injectable } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import type { IsoDayRange, KpiDayStoreRangeSource } from '@lib/kpi-day-store';
import {
    DAY_STORE_REREAD_MARK_PREFIX,
    DAY_STORE_REREAD_MARK_TTL_MS,
} from '../constants/day-store.const';

/**
 * Отметка «идёт перечитка» по «Пересчитать» отчёта (портал, период,
 * источник) в Redis: ставится атомарно (SET NX) при постановке цепочки —
 * уже стоит, значит перечитка этого периода идёт и вторая не ставится;
 * снимает её последний месяц цепочки, TTL — запас на умерший воркер.
 * Пока отметка есть, эфир за этот период из хранилища не берётся.
 */
@Injectable()
export class DayStoreRereadMarkService {
    constructor(private readonly redisService: RedisService) {}

    /** Поставить, если её нет: true — поставлена (перечитку ставить). */
    async take(
        domain: string,
        period: IsoDayRange,
        source: KpiDayStoreRangeSource,
    ): Promise<boolean> {
        const set = await this.redisService
            .getClient()
            .set(
                this.key(domain, period, source),
                '1',
                'PX',
                DAY_STORE_REREAD_MARK_TTL_MS,
                'NX',
            );
        return set === 'OK';
    }

    /** Идёт ли перечитка этого периода. */
    async isTaken(
        domain: string,
        period: IsoDayRange,
        source: KpiDayStoreRangeSource,
    ): Promise<boolean> {
        const exists = await this.redisService
            .getClient()
            .exists(this.key(domain, period, source));
        return exists === 1;
    }

    /** Снять (конец цепочки или сбой постановки). */
    async release(
        domain: string,
        period: IsoDayRange,
        source: KpiDayStoreRangeSource,
    ): Promise<void> {
        await this.redisService
            .getClient()
            .del(this.key(domain, period, source));
    }

    private key(
        domain: string,
        period: IsoDayRange,
        source: KpiDayStoreRangeSource,
    ): string {
        return `${DAY_STORE_REREAD_MARK_PREFIX}:${domain}:${period.from}:${period.to}:${source}`;
    }
}
