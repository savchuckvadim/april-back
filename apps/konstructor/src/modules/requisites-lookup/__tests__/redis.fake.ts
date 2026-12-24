import type { RedisService } from '@lib/core/redis/redis.service';

/** Redis-заглушка в памяти: get/set/incr/expire со сроками; fail делает любое обращение ошибкой. */
export const makeRedis = (fail = false) => {
    const store = new Map<string, string>();
    const ttl = new Map<string, number>();
    const down = () => Promise.reject(new Error('redis down'));
    const client = {
        get: jest.fn((key: string) =>
            fail ? down() : Promise.resolve(store.get(key) ?? null),
        ),
        set: jest.fn((key: string, value: string, _ex: string, sec: number) => {
            if (fail) return down();
            store.set(key, value);
            ttl.set(key, sec);
            return Promise.resolve('OK');
        }),
        incr: jest.fn((key: string) => {
            if (fail) return down();
            const next = Number(store.get(key) ?? 0) + 1;
            store.set(key, String(next));
            return Promise.resolve(next);
        }),
        expire: jest.fn((key: string, sec: number) => {
            if (fail) return down();
            ttl.set(key, sec);
            return Promise.resolve(1);
        }),
    };
    return {
        service: { getClient: () => client } as unknown as RedisService,
        store,
        ttl,
        client,
    };
};

/** Ключи кэша ответов (без счётчиков лимитов). */
export const cacheKeys = (store: Map<string, string>): string[] =>
    [...store.keys()].filter(key => !key.includes(':limit:'));
