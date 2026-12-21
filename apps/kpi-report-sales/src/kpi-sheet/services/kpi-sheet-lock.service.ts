import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import { KPI_SHEET_LOG_TAG } from '@lib/kpi-sheet';
import {
    KPI_SHEET_LOCK_POLL_MS,
    KPI_SHEET_LOCK_PREFIX,
    KPI_SHEET_LOCK_TTL_MS,
    KPI_SHEET_LOCK_WAIT_MS,
} from '../constants/kpi-sheet-app.const';

/** Снятие только своим токеном (атомарно). */
const RELEASE_LUA =
    "if redis.call('get', KEYS[1]) == ARGV[1] then " +
    "return redis.call('del', KEYS[1]) else return 0 end";

/** Взятый замок записи портала. */
export interface KpiSheetLock {
    key: string;
    token: string;
}

/** Ожидание занятого замка. */
export interface KpiSheetLockWait {
    waitMs: number;
    pollMs: number;
    sleep: (ms: number) => Promise<void>;
}

const DEFAULT_WAIT: KpiSheetLockWait = {
    waitMs: KPI_SHEET_LOCK_WAIT_MS,
    pollMs: KPI_SHEET_LOCK_POLL_MS,
    sleep: ms =>
        new Promise(resolve => {
            setTimeout(resolve, ms);
        }),
};

/**
 * Свой замок записи портала в Google-таблицу (НЕ замок хранилища: запись
 * строк хранилища не трогает и не должна задерживать дочитку и отчёт):
 * SET NX PX с токеном, TTL 15 минут (запись умершего воркера отпускает
 * сама), снятие — Lua только своим токеном. Две джобы одного портала на
 * разных узлах не пишут лист одновременно: вторая ждёт до 2 минут.
 */
@Injectable()
export class KpiSheetLockService {
    private readonly logger = new Logger(KpiSheetLockService.name);

    constructor(private readonly redis: RedisService) {}

    /** Взять замок портала; занят дольше ожидания — null. */
    async acquire(
        domain: string,
        wait: KpiSheetLockWait = DEFAULT_WAIT,
    ): Promise<KpiSheetLock | null> {
        const key = `${KPI_SHEET_LOCK_PREFIX}:${domain}`;
        const token = randomUUID();
        for (let waited = 0; ; waited += wait.pollMs) {
            const result = await this.redis
                .getClient()
                .set(key, token, 'PX', KPI_SHEET_LOCK_TTL_MS, 'NX');
            if (result === 'OK') return { key, token };
            if (waited + wait.pollMs > wait.waitMs) return null;
            await wait.sleep(wait.pollMs);
        }
    }

    /** Снять свой замок; сбой — warn (замок истечёт сам). */
    async release(lock: KpiSheetLock): Promise<void> {
        try {
            await this.redis
                .getClient()
                .eval(RELEASE_LUA, 1, lock.key, lock.token);
        } catch (error) {
            this.logger.warn(
                `${KPI_SHEET_LOG_TAG} замок ${lock.key} не снят — ${(error as Error).message}`,
            );
        }
    }
}
