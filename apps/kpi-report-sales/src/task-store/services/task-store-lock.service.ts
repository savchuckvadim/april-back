import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { KpiTaskStoreJobKind } from '@lib/kpi-task-store';
import { RedisService } from '@/core/redis/redis.service';
import {
    DAY_STORE_LOCK_RELEASE_SCRIPT,
    DAY_STORE_LOCK_RENEW_SCRIPT,
} from '../../day-store/services/day-store-lock.service';
import {
    KPI_TASK_STORE_LOCK_PREFIX,
    KPI_TASK_STORE_LOCK_RENEW_MS,
    KPI_TASK_STORE_LOCK_TTL_MS,
} from '../constants/task-store.const';
import {
    formatTaskStoreLockValue,
    parseTaskStoreLockValue,
    type KpiTaskStoreLockHolder,
} from '../lib/task-store-lock-value.util';

/** Взятый замок: снять можно только своим токеном; продление — таймером. */
export interface KpiTaskStoreLock {
    key: string;
    token: string;
    renewTimer: ReturnType<typeof setInterval>;
}

/**
 * Ожидание занятого замка: только пока его держит проход одного из видов
 * (короткая дочитка на входе ждёт соседнюю дочитку, но не перечитку).
 */
export interface KpiTaskStoreLockWait {
    waitMs: number;
    pollMs: number;
    whileHeldBy: readonly KpiTaskStoreJobKind[];
}

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

export const kpiTaskStoreLockKey = (domain: string): string =>
    `${KPI_TASK_STORE_LOCK_PREFIX}:${domain}`;

/**
 * Замок хранилища задач на портал (свой префикс, замок хранилища дней не
 * трогаем): проходы одного портала не идут одновременно — ни между
 * воркерами, ни с короткой дочиткой на входе. SET NX PX с TTL 2 минуты и
 * продлением каждые 30 с, пока проход идёт: замок умершего воркера
 * освобождается сам. Снятие и продление — Lua-скриптами своим токеном (те
 * же скрипты, что у замка хранилища дней). @Injectable без
 * bitrix-состояния: только ключи Redis.
 */
@Injectable()
export class KpiTaskStoreLockService {
    private readonly logger = new Logger(KpiTaskStoreLockService.name);

    constructor(private readonly redisService: RedisService) {}

    /** Взять замок под проход `kind`; занят (дольше ожидания) — null. */
    async acquire(
        domain: string,
        kind: KpiTaskStoreJobKind,
        wait?: KpiTaskStoreLockWait,
    ): Promise<KpiTaskStoreLock | null> {
        const key = kpiTaskStoreLockKey(domain);
        const id = randomUUID();
        const deadline = Date.now() + (wait?.waitMs ?? 0);
        for (;;) {
            const token = formatTaskStoreLockValue(
                { kind, startedAt: new Date() },
                id,
            );
            const locked = await this.redisService
                .getClient()
                .set(key, token, 'PX', KPI_TASK_STORE_LOCK_TTL_MS, 'NX');
            if (locked) {
                return { key, token, renewTimer: this.renew(key, token) };
            }
            if (!wait || Date.now() > deadline) return null;
            const holder = await this.holder(domain);
            if (holder === null) {
                // Освободился между SET и GET — сразу ещё раз; чужой формат — сдаться.
                if (await this.isFree(key)) continue;
                return null;
            }
            if (!wait.whileHeldBy.includes(holder.kind)) return null;
            if (Date.now() + wait.pollMs > deadline) return null;
            await sleep(wait.pollMs);
        }
    }

    /** Кто держит замок портала; свободен или чужой формат — null. */
    async holder(domain: string): Promise<KpiTaskStoreLockHolder | null> {
        const value = await this.redisService
            .getClient()
            .get(kpiTaskStoreLockKey(domain));
        return value === null ? null : parseTaskStoreLockValue(value);
    }

    /** Снять свой замок (чужой, взятый после протухания, не трогаем). */
    async release(lock: KpiTaskStoreLock): Promise<void> {
        clearInterval(lock.renewTimer);
        await this.redisService
            .getClient()
            .eval(DAY_STORE_LOCK_RELEASE_SCRIPT, 1, lock.key, lock.token)
            .catch((error: Error) =>
                this.logger.warn(
                    `замок ${lock.key} не снят (истечёт сам): ${error.message}`,
                ),
            );
    }

    private async isFree(key: string): Promise<boolean> {
        return (await this.redisService.getClient().exists(key)) === 0;
    }

    private renew(key: string, token: string): ReturnType<typeof setInterval> {
        const timer = setInterval(() => {
            this.redisService
                .getClient()
                .eval(
                    DAY_STORE_LOCK_RENEW_SCRIPT,
                    1,
                    key,
                    token,
                    String(KPI_TASK_STORE_LOCK_TTL_MS),
                )
                .then(renewed => {
                    if (Number(renewed) !== 0) return;
                    clearInterval(timer);
                    this.logger.warn(
                        `замок ${key} уже не наш (продление вернуло 0) — проходы могут пересечься`,
                    );
                })
                .catch((error: Error) =>
                    this.logger.warn(
                        `замок ${key} не продлён: ${error.message}`,
                    ),
                );
        }, KPI_TASK_STORE_LOCK_RENEW_MS);
        timer.unref?.();
        return timer;
    }
}
