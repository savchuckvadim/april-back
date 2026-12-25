import type { RedisLockClient } from '../redis-lock';
import {
    REDIS_LOCK_RELEASE_SCRIPT,
    REDIS_LOCK_RENEW_OR_RESTORE_SCRIPT,
} from '../redis-lock';

/**
 * Redis в памяти для тестов замков (redis-lock.ts). В отличие от
 * `createInMemoryRedis` ключи истекают по `Date.now()`: с фейковыми
 * таймерами видно, переживёт ли замок свой срок.
 */
export interface InMemoryLockRedis {
    client: RedisLockClient;
    /** Живое значение ключа; истёк или снят — null. */
    valueOf(key: string): string | null;
    /** Записать ключ в обход замка: чужой токен, замок прошлой версии. */
    put(key: string, value: string, ttlMs: number): void;
    /** Удалить ключ в обход замка: DEL прошлой версии без токена. */
    drop(key: string): void;
    /** Следующие обращения падают, пока не вернуть false. */
    fail(down: boolean): void;
}

export const createInMemoryLockRedis = (): InMemoryLockRedis => {
    const store = new Map<string, { value: string; until: number }>();
    let down = false;

    const valueOf = (key: string): string | null => {
        const entry = store.get(key);
        if (!entry) return null;
        if (entry.until > Date.now()) return entry.value;
        store.delete(key);
        return null;
    };
    const put = (key: string, value: string, ttlMs: number): void => {
        store.set(key, { value, until: Date.now() + ttlMs });
    };

    /** Lua-скрипты замка: значение сверяется с токеном, затем действие. */
    const runScript = (
        script: string,
        key: string,
        token: string,
        ttlMs: number,
    ): number => {
        const current = valueOf(key);
        const restores =
            script === REDIS_LOCK_RENEW_OR_RESTORE_SCRIPT && current === null;
        if (current !== token && !restores) return 0;
        if (script === REDIS_LOCK_RELEASE_SCRIPT) {
            store.delete(key);
            return 1;
        }
        put(key, token, ttlMs);
        return 1;
    };

    const answer = <T>(work: () => T): Promise<T> =>
        down
            ? Promise.reject(new Error('redis недоступен'))
            : Promise.resolve(work());

    const client = {
        set: (key: string, value: string, _px: 'PX', ttlMs: number) =>
            answer(() => {
                if (valueOf(key) !== null) return null;
                put(key, value, ttlMs);
                return 'OK';
            }),
        eval: (
            script: string,
            _keys: number,
            key: string,
            token: string,
            ttlMs?: string,
        ) => answer(() => runScript(script, key, token, Number(ttlMs ?? 0))),
    };

    return {
        client: client as unknown as RedisLockClient,
        valueOf,
        put,
        drop: key => void store.delete(key),
        fail: value => {
            down = value;
        },
    };
};
