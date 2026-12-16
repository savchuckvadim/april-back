import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import {
    DAY_STORE_LOCK_NO_WAIT,
    DAY_STORE_LOCK_PREFIX,
    DAY_STORE_LOCK_RENEW_MS,
    DAY_STORE_LOCK_TTL_MS,
    type DayStoreLockKind,
} from '../constants/day-store.const';
import {
    formatLockValue,
    parseLockValue,
    type DayStoreLockHolder,
} from '../lib/day-store-lock-value.util';

/** Взятый замок: снять можно только своим токеном; продление — таймером. */
export interface DayStoreLock {
    key: string;
    /** Значение замка целиком (вид, начало, uuid) — им снимают и продлевают. */
    token: string;
    renewTimer: ReturnType<typeof setInterval>;
}

/** Ожидание занятого замка: сколько ждать и как часто спрашивать. */
export interface DayStoreLockWait {
    waitMs: number;
    pollMs: number;
    /**
     * Ждать, только пока замок держит работа одного из этих видов; держит
     * другая (или старое значение без вида) — сразу null. Не задано — ждать
     * любого держателя.
     */
    whileHeldBy?: readonly DayStoreLockKind[];
}

/** Что делать после занятого SET NX: ждать, повторить сразу или сдаться. */
const NEXT = { wait: 'wait', retry: 'retry', stop: 'stop' } as const;
type LockNext = (typeof NEXT)[keyof typeof NEXT];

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

const lockKey = (domain: string): string =>
    `${DAY_STORE_LOCK_PREFIX}:${domain}`;

/**
 * Один замок записи на портал для всех писателей хранилища (дочитка,
 * загрузка дня, история): два воркера не пишут строки одного портала
 * одновременно. SET NX PX с TTL 2 минуты и продлением каждые 30 с, пока
 * операция идёт: замок умершего воркера освобождается сам за 2 минуты, а
 * живая долгая операция его не теряет. Снятие и продление — Lua-скриптами
 * только своим токеном. В значении — вид работы и момент начала: путь
 * отчёта ждёт только короткую соседнюю дочитку (`whileHeldBy`). Джобы
 * загрузки ждут занятый замок (опрос).
 */
@Injectable()
export class DayStoreLockService {
    private readonly logger = new Logger(DayStoreLockService.name);

    constructor(private readonly redisService: RedisService) {}

    /** Взять замок записи портала под работу `kind`; занят дольше ожидания — null. */
    async acquire(
        domain: string,
        kind: DayStoreLockKind,
        wait: DayStoreLockWait = DAY_STORE_LOCK_NO_WAIT,
    ): Promise<DayStoreLock | null> {
        const key = lockKey(domain);
        const id = randomUUID();
        const deadline = Date.now() + wait.waitMs;
        for (;;) {
            // Момент начала — этой попытки: ожидание соседа в «идёт N с» не входит.
            const token = formatLockValue({ kind, startedAt: new Date() }, id);
            const locked = await this.redisService
                .getClient()
                .set(key, token, 'PX', DAY_STORE_LOCK_TTL_MS, 'NX');
            if (locked) {
                return { key, token, renewTimer: this.renew(key, token) };
            }
            const next = await this.next(key, wait);
            if (next === NEXT.stop) return null;
            // Освободился между SET и GET — повтор сразу, без паузы опроса.
            const pause = next === NEXT.retry ? 0 : wait.pollMs;
            if (Date.now() + pause > deadline) return null;
            if (next === NEXT.wait) await sleep(pause);
        }
    }

    /** Кто держит замок портала: свободен или старое значение — null. */
    async holder(domain: string): Promise<DayStoreLockHolder | null> {
        const value = await this.redisService.getClient().get(lockKey(domain));
        return value === null ? null : parseLockValue(value);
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
     * Замок занят: без `whileHeldBy` — ждать; иначе по держателю — его вид
     * в списке — ждать, освободился между SET и GET — повторить сразу,
     * другой вид или старое значение — сдаться.
     */
    private async next(key: string, wait: DayStoreLockWait): Promise<LockNext> {
        if (!wait.whileHeldBy) return NEXT.wait;
        const value = await this.redisService.getClient().get(key);
        if (value === null) return NEXT.retry;
        const holder = parseLockValue(value);
        return holder && wait.whileHeldBy.includes(holder.kind)
            ? NEXT.wait
            : NEXT.stop;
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
