import { Injectable } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import type { IsoDayRange, KpiDayStoreRangeSource } from '@lib/kpi-day-store';
import {
    DAY_STORE_LOCK_RELEASE_SCRIPT,
    DAY_STORE_LOCK_RENEW_SCRIPT,
} from './day-store-lock.service';
import {
    DAY_STORE_REREAD_MARK_PREFIX,
    DAY_STORE_REREAD_MARK_TTL_MS,
} from '../constants/day-store.const';

/** Чья перечитка: портал, весь период «Пересчитать», источник. */
export interface DayStoreRereadMarkAt {
    domain: string;
    period: IsoDayRange;
    source: KpiDayStoreRangeSource;
}

/**
 * Отметка «идёт перечитка» по «Пересчитать» отчёта (портал, период,
 * источник) в Redis: ставится атомарно (SET NX) при постановке цепочки —
 * уже стоит, значит перечитка этого периода идёт и вторая не ставится.
 * Значение — метка цепочки (stamp): продлевает её каждый месяц цепочки,
 * снимает последний — только свою (Lua, как у замка записи); TTL — запас
 * на умерший воркер. Пока отметка есть, эфир за этот период из хранилища
 * не берётся.
 */
@Injectable()
export class DayStoreRereadMarkService {
    constructor(private readonly redisService: RedisService) {}

    /** Поставить, если её нет: true — поставлена (перечитку ставить). */
    async take(at: DayStoreRereadMarkAt, token: string): Promise<boolean> {
        const set = await this.redisService
            .getClient()
            .set(this.key(at), token, 'PX', DAY_STORE_REREAD_MARK_TTL_MS, 'NX');
        return set === 'OK';
    }

    /** Очередной месяц цепочки — продлить свою отметку. */
    async renew(at: DayStoreRereadMarkAt, token: string): Promise<void> {
        await this.redisService
            .getClient()
            .eval(
                DAY_STORE_LOCK_RENEW_SCRIPT,
                1,
                this.key(at),
                token,
                String(DAY_STORE_REREAD_MARK_TTL_MS),
            );
    }

    /** Идёт ли перечитка этого периода. */
    async isTaken(at: DayStoreRereadMarkAt): Promise<boolean> {
        const exists = await this.redisService.getClient().exists(this.key(at));
        return exists === 1;
    }

    /** Снять свою (конец цепочки или сбой постановки). */
    async release(at: DayStoreRereadMarkAt, token: string): Promise<void> {
        await this.redisService
            .getClient()
            .eval(DAY_STORE_LOCK_RELEASE_SCRIPT, 1, this.key(at), token);
    }

    private key(at: DayStoreRereadMarkAt): string {
        return `${DAY_STORE_REREAD_MARK_PREFIX}:${at.domain}:${at.period.from}:${at.period.to}:${at.source}`;
    }
}
