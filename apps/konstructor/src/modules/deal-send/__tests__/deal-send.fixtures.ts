import type { RedisService } from '@lib/core/redis/redis.service';

export const DOMAIN = 'gsr.bitrix24.ru';
export const REQUEST_KEY = 'a1b2c3d4-0000-4000-8000-000000000001';

/** Redis в памяти: `SET … [NX]`, `GET`, `DEL` — всё, чем пользуется модуль. */
export const makeRedis = () => {
    const store = new Map<string, string>();
    const client = {
        set: jest.fn((key: string, value: string, ...options: unknown[]) => {
            if (options.includes('NX') && store.has(key)) {
                return Promise.resolve(null);
            }
            store.set(key, value);
            return Promise.resolve('OK');
        }),
        get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
        del: jest.fn((key: string) =>
            Promise.resolve(store.delete(key) ? 1 : 0),
        ),
    };
    return {
        store,
        client,
        service: { getClient: () => client } as unknown as RedisService,
    };
};

/** Ответ Битрикса с ошибкой: статус HTTP и тело `{ error, error_description }`. */
export const bitrixError = (status: number, error: string) =>
    Object.assign(new Error(`HTTP ${status}`), {
        response: { status, data: { error, error_description: 'причина' } },
    });

/** Ответа не было: таймаут или обрыв, сделка могла создаться. */
export const lostAnswer = () =>
    Object.assign(new Error('timeout of 30000ms exceeded'), {
        code: 'ECONNABORTED',
    });
