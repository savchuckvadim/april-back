import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import {
    DAY_STORE_LOCK_PREFIX,
    DAY_STORE_LOCK_RENEW_MS,
    DAY_STORE_LOCK_TTL_MS,
} from '../constants/day-store.const';

/** Взятый замок: снять можно только своим токеном; продление — таймером. */
export interface DayStoreLock {
    key: string;
    token: string;
    renewTimer: ReturnType<typeof setInterval>;
}

/** Ожидание занятого замка: сколько ждать и как часто спрашивать. */
export interface DayStoreLockWait {
    waitMs: number;
    pollMs: number;
}

const NO_WAIT: DayStoreLockWait = { waitMs: 0, pollMs: 0 };

/** Атомарное снятие: удалить ключ, только если в нём наш токен. */
export const DAY_STORE_LOCK_RELEASE_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] then " +
    "return redis.call('del', KEYS[1]) else return 0 end";

/** Атомарное продление: только своего замка. */
export const DAY_STORE_LOCK_RENEW_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] then " +
    "return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/**
 * Один замок записи на портал для всех писателей хранилища (дочитка,
 * загрузка дня, история): два воркера не пишут строки одного портала
 * одновременно. SET NX PX с TTL 2 минуты и продлением каждые 30 с, пока
 * операция идёт: замок умершего воркера освобождается сам за 2 минуты, а
 * живая долгая операция его не теряет. Снятие и продление — Lua-скриптами
 * только своим токеном. Джобы загрузки ждут занятый замок (опрос).
 */
@Injectable()
export class DayStoreLockService {
    private readonly logger = new Logger(DayStoreLockService.name);

    constructor(private readonly redisService: RedisService) {}

    /** Взять замок записи портала; занят дольше ожидания — null. */
    async acquire(
        domain: string,
        wait: DayStoreLockWait = NO_WAIT,
    ): Promise<DayStoreLock | null> {
        const key = `${DAY_STORE_LOCK_PREFIX}:${domain}`;
        const token = randomUUID();
        const deadline = Date.now() + wait.waitMs;
        for (;;) {
            const locked = await this.redisService
                .getClient()
                .set(key, token, 'PX', DAY_STORE_LOCK_TTL_MS, 'NX');
            if (locked) {
                return { key, token, renewTimer: this.renew(key, token) };
            }
            if (Date.now() + wait.pollMs > deadline) return null;
            await sleep(wait.pollMs);
        }
    }

    /** Снять свой замок (чужой, взятый после протухания, не трогаем). */
    async release(lock: DayStoreLock): Promise<void> {
        clearInterval(lock.renewTimer);
        await this.redisService
            .getClient()
            .eval(DAY_STORE_LOCK_RELEASE_SCRIPT, 1, lock.key, lock.token)
            .catch(() => undefined);
    }

    /**
     * Продлевать замок каждые 30 с, пока он не снят. Продление вернуло 0 —
     * замок уже не наш (протух, взял другой воркер): warn и больше не
     * продлевать.
     */
    private renew(key: string, token: string): ReturnType<typeof setInterval> {
        const timer = setInterval(() => {
            this.redisService
                .getClient()
                .eval(
                    DAY_STORE_LOCK_RENEW_SCRIPT,
                    1,
                    key,
                    token,
                    String(DAY_STORE_LOCK_TTL_MS),
                )
                .then(renewed => {
                    if (Number(renewed) !== 0) return;
                    clearInterval(timer);
                    this.logger.warn(
                        `замок ${key} уже не наш (продление вернуло 0) — запись может пересечься с другим воркером`,
                    );
                })
                .catch((error: Error) =>
                    this.logger.warn(
                        `замок ${key} не продлён: ${error.message}`,
                    ),
                );
        }, DAY_STORE_LOCK_RENEW_MS);
        timer.unref?.();
        return timer;
    }
}
