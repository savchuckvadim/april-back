import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';

/**
 * Лок обновления токена в Redis — один на установку для всех процессов и узлов.
 * Снимается только своим значением: если обновление затянулось дольше TTL и лок
 * уже взял другой процесс, чужой лок не трогаем.
 */
const RELEASE_OWN_LOCK_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

export const REFRESH_LOCK_STATE = {
    /** Лок наш: обновляем, потом release() */
    ACQUIRED: 'acquired',
    /** Лок у другого процесса: ждём, пока он обновит токен в БД */
    BUSY: 'busy',
    /** Redis недоступен (например, секунды смены главного Redis) */
    UNAVAILABLE: 'unavailable',
} as const;

export type RefreshLock =
    | {
          state: typeof REFRESH_LOCK_STATE.ACQUIRED;
          release: () => Promise<void>;
      }
    | { state: typeof REFRESH_LOCK_STATE.BUSY }
    | { state: typeof REFRESH_LOCK_STATE.UNAVAILABLE };

export async function acquireRefreshLock(
    redis: Redis,
    key: string,
    ttlMs: number,
): Promise<RefreshLock> {
    const value = randomUUID();
    try {
        const acquired =
            (await redis.set(key, value, 'PX', ttlMs, 'NX')) === 'OK';
        if (!acquired) {
            return { state: REFRESH_LOCK_STATE.BUSY };
        }
    } catch {
        return { state: REFRESH_LOCK_STATE.UNAVAILABLE };
    }
    return {
        state: REFRESH_LOCK_STATE.ACQUIRED,
        release: async () => {
            try {
                await redis.eval(RELEASE_OWN_LOCK_SCRIPT, 1, key, value);
            } catch {
                // Redis недоступен — лок истечёт сам по TTL
            }
        },
    };
}
