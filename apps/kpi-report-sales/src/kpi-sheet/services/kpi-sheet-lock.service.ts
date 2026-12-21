import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import { KPI_SHEET_LOG_TAG } from '@lib/kpi-sheet';
import {
    KPI_SHEET_LOCK_POLL_MS,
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
 * Свои замки записи в Google-таблицу (НЕ замок хранилища: запись строк
 * хранилища не трогает и не должна задерживать дочитку и отчёт): по
 * порталу и по цели (таблица + лист). SET NX PX с токеном, TTL 15 минут
 * (запись умершего воркера отпускает сама), снятие — Lua только своим
 * токеном. Занято дольше 15 с — null (джоба откладывается).
 */
@Injectable()
export class KpiSheetLockService {
    private readonly logger = new Logger(KpiSheetLockService.name);

    constructor(private readonly redis: RedisService) {}

    /** Взять замок по ключу; занят дольше ожидания — null. */
    async acquire(
        key: string,
        wait: KpiSheetLockWait = DEFAULT_WAIT,
    ): Promise<KpiSheetLock | null> {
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
