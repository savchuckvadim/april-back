import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RedisService } from '@/core/redis/redis.service';
import { PLAN_DAYS_LOG_TAG } from '../constants/plan-days.const';

/** Снятие только своим токеном (атомарно). */
const RELEASE_LUA =
    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

/** Продление только своим токеном (атомарно). */
const EXTEND_LUA =
    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/** Замок потерян (продлить не удалось) — работу под ним продолжать нельзя. */
export class PlanLockLostError extends Error {
    constructor(key: string) {
        super(`Замок ${key} потерян (продление не удалось) — работа прервана`);
        this.name = 'PlanLockLostError';
    }
}

/** Взятый замок: ключ и токен владельца. */
export interface PlanLock {
    key: string;
    token: string;
}

/**
 * Замки планов по дням в Redis (первый перенос полей, зеркало портала и
 * применение журнала под ним):
 * `SET NX PX` с токеном, продление и снятие — только своим токеном. Без
 * bitrix-состояния.
 */
@Injectable()
export class PlanLockService {
    private readonly logger = new Logger(PlanLockService.name);

    constructor(private readonly redisService: RedisService) {}

    /** Взять замок; занят — null. */
    async acquire(key: string, ttlMs: number): Promise<PlanLock | null> {
        const token = randomUUID();
        const result = await this.redisService
            .getClient()
            .set(key, token, 'PX', ttlMs, 'NX');
        return result === 'OK' ? { key, token } : null;
    }

    /** Продлить свой замок; уже не наш — false и warn. */
    async extend(lock: PlanLock, ttlMs: number): Promise<boolean> {
        const result = await this.redisService
            .getClient()
            .eval(EXTEND_LUA, 1, lock.key, lock.token, String(ttlMs));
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
        await this.redisService
            .getClient()
            .eval(RELEASE_LUA, 1, lock.key, lock.token)
            .catch((error: unknown) =>
                this.logger.warn(
                    `${PLAN_DAYS_LOG_TAG} замок ${lock.key} не снят — ${messageOf(error)}`,
                ),
            );
    }
}
