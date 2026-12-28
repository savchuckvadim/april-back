import type { RedisService } from '@lib/core/redis/redis.service';
import { createInMemoryLockRedis } from '@lib/core/redis/testing/in-memory-lock-redis';
import { createInMemoryRedis } from '@lib/core/redis/testing/in-memory-redis';

/** Замки и готовые ответы в одном Redis: у каждой заготовки только свои команды. */
export const makeHandoverRedis = () => {
    const cache = createInMemoryRedis();
    const lock = createInMemoryLockRedis();
    const answers = cache.redis.getClient();
    const client = {
        status: 'ready',
        get: (key: string) => answers.get(key),
        set: (key: string, ...rest: never[]) =>
            (key.includes(':lock:')
                ? (lock.client.set as (...args: unknown[]) => unknown)
                : (answers.set.bind(answers) as (
                      ...args: unknown[]
                  ) => unknown))(key, ...rest),
        eval: (...args: never[]) =>
            (lock.client.eval as (...params: unknown[]) => unknown)(...args),
    };
    return {
        lock,
        redis: { getClient: () => client } as unknown as RedisService,
    };
};
