import { Injectable, Logger } from '@nestjs/common';
import {
    acquireRedisLock,
    type HeldRedisLock,
    REDIS_LOCK_RENEW_SCRIPT,
} from '@lib/core/redis/redis-lock';
import { RedisService } from '@/core/redis/redis.service';
import { PLAN_DAYS_LOG_TAG } from '../constants/plan-days.const';

/** Замок потерян (продлить не удалось) — работу под ним продолжать нельзя. */
export class PlanLockLostError extends Error {
    constructor(key: string) {
        super(`Замок ${key} потерян (продление не удалось) — работа прервана`);
        this.name = 'PlanLockLostError';
    }
}

/** Взятый замок: ключ и токен владельца, снятие. */
export type PlanLock = HeldRedisLock;

/**
 * Замки планов по дням в Redis (первый перенос полей, зеркало портала и
 * применение журнала под ним):
 * `SET NX PX` с токеном, продление и снятие — только своим токеном. Без
 * bitrix-состояния.
 *
 * Пока работа жива, замок продлевается сам (redis-lock.ts): срок — 5 минут, а
 * пауза ядра Битрикса при лимите времени метода — до 10. `extendOrFail`
 * между шагами остаётся: он прерывает работу, если замок всё же потерян.
 */
@Injectable()
export class PlanLockService {
    private readonly logger = new Logger(PlanLockService.name);

    constructor(private readonly redisService: RedisService) {}

    /** Взять замок; занят — null. */
    async acquire(key: string, ttlMs: number): Promise<PlanLock | null> {
        return acquireRedisLock(this.redisService.getClient(), {
            key,
            ttlMs,
            logger: this.logger,
        });
    }

    /** Продлить свой замок; уже не наш — false и warn. */
    async extend(lock: PlanLock, ttlMs: number): Promise<boolean> {
        const result = await this.redisService
            .getClient()
            .eval(
                REDIS_LOCK_RENEW_SCRIPT,
                1,
                lock.key,
                lock.token,
                String(ttlMs),
            );
        if (result === 1) return true;
        this.logger.warn(
            `${PLAN_DAYS_LOG_TAG} замок ${lock.key} уже не наш — продление не удалось`,
        );
        return false;
    }

    /** Продлить свой замок; не вышло — `PlanLockLostError` (работа прерывается). */
    async extendOrFail(lock: PlanLock, ttlMs: number): Promise<void> {
        if (!(await this.extend(lock, ttlMs))) {
            throw new PlanLockLostError(lock.key);
        }
    }

    /** Снять свой замок; сбой — только warn (замок истечёт сам). */
    async release(lock: PlanLock): Promise<void> {
        await lock.release();
    }
}
