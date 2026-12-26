import { ConfigService } from '@nestjs/config';
import { REDIS_CONNECTION_MODE, createRedisOptions } from '../redis.config';
import { reconnectOnReadonly } from '../redis-sentinel.util';

// ConfigService сначала смотрит в process.env — переменные Redis машины, где идут тесты,
// не должны попасть в проверку
const REDIS_ENV_KEYS = [
    'REDIS_URL',
    'REDIS_HOST',
    'REDIS_PORT',
    'REDIS_PASSWORD',
    'REDIS_SENTINELS',
    'REDIS_SENTINEL_MASTER',
] as const;

const config = (
    env: Partial<Record<(typeof REDIS_ENV_KEYS)[number], string>>,
) => new ConfigService(env);

describe('createRedisOptions', () => {
    const saved: Partial<Record<string, string>> = {};

    beforeEach(() => {
        for (const key of REDIS_ENV_KEYS) {
            saved[key] = process.env[key];
            delete process.env[key];
        }
    });

    afterEach(() => {
        for (const key of REDIS_ENV_KEYS) {
            if (saved[key] === undefined) delete process.env[key];
            else process.env[key] = saved[key];
        }
    });

    describe('один Redis — как раньше', () => {
        it('без переменных — redis:6379', () => {
            const settings = createRedisOptions(config({}));
            expect(settings.mode).toBe(REDIS_CONNECTION_MODE.SINGLE);
            expect(settings.url).toBeUndefined();
            expect(settings.options).toEqual({
                host: 'redis',
                port: 6379,
                maxRetriesPerRequest: 3,
                connectTimeout: 10000,
            });
        });

        it('REDIS_HOST и REDIS_PORT', () => {
            const settings = createRedisOptions(
                config({ REDIS_HOST: '127.0.0.1', REDIS_PORT: '6228' }),
            );
            expect(settings.options).toMatchObject({
                host: '127.0.0.1',
                port: 6228,
            });
            expect(settings.description).toBe('один Redis 127.0.0.1:6228');
        });

        it('пустой REDIS_HOST остаётся пустым, как раньше (ioredis идёт на localhost)', () => {
            const settings = createRedisOptions(config({ REDIS_HOST: '' }));
            expect(settings.options.host).toBe('');
        });

        it('REDIS_URL — строкой, без хоста и порта в настройках', () => {
            const settings = createRedisOptions(
                config({
                    REDIS_URL: 'redis://redis:6379',
                    REDIS_HOST: 'other',
                }),
            );
            expect(settings.url).toBe('redis://redis:6379');
            expect(settings.options).toEqual({
                maxRetriesPerRequest: 3,
                connectTimeout: 10000,
            });
        });

        it('REDIS_PASSWORD не передаётся: на нынешнем проде Redis без пароля', () => {
            const settings = createRedisOptions(
                config({ REDIS_HOST: 'redis', REDIS_PASSWORD: 'secret' }),
            );
            expect(settings.options.password).toBeUndefined();
        });

        it('пустой REDIS_SENTINELS — режим одного Redis', () => {
            const settings = createRedisOptions(
                config({ REDIS_SENTINELS: ' ', REDIS_HOST: 'redis' }),
            );
            expect(settings.mode).toBe(REDIS_CONNECTION_MODE.SINGLE);
        });
    });

    describe('через Sentinel', () => {
        const sentinels = '10.10.0.1:26379,10.10.0.2:26379,10.10.0.3:26379';

        it('список Sentinel, группа, пароль и переподключение при READONLY', () => {
            const settings = createRedisOptions(
                config({
                    REDIS_SENTINELS: sentinels,
                    REDIS_SENTINEL_MASTER: 'april',
                    REDIS_PASSWORD: 'secret',
                }),
            );
            expect(settings.mode).toBe(REDIS_CONNECTION_MODE.SENTINEL);
            expect(settings.url).toBeUndefined();
            expect(settings.options).toMatchObject({
                sentinels: [
                    { host: '10.10.0.1', port: 26379 },
                    { host: '10.10.0.2', port: 26379 },
                    { host: '10.10.0.3', port: 26379 },
                ],
                name: 'april',
                password: 'secret',
                maxRetriesPerRequest: 3,
                connectTimeout: 10000,
            });
            expect(settings.options.reconnectOnError).toBe(reconnectOnReadonly);
        });

        it('о смене главного клиент узнаёт от Sentinel, а не ждёт обрыва соединения', () => {
            const settings = createRedisOptions(
                config({ REDIS_SENTINELS: sentinels }),
            );
            expect(settings.options.failoverDetector).toBe(true);
        });

        it('в режиме одного Redis слежения за сменой главного нет', () => {
            const settings = createRedisOptions(config({}));
            expect(settings.options.failoverDetector).toBeUndefined();
        });

        it('REDIS_URL и REDIS_HOST при этом не используются', () => {
            const settings = createRedisOptions(
                config({
                    REDIS_SENTINELS: sentinels,
                    REDIS_URL: 'redis://redis:6379',
                    REDIS_HOST: 'redis',
                }),
            );
            expect(settings.url).toBeUndefined();
            expect(settings.options.host).toBeUndefined();
        });

        it('без REDIS_SENTINEL_MASTER — группа april, без пароля — без пароля', () => {
            const settings = createRedisOptions(
                config({ REDIS_SENTINELS: sentinels }),
            );
            expect(settings.options.name).toBe('april');
            expect(settings.options.password).toBeUndefined();
        });

        it('в описании для журнала нет пароля', () => {
            const settings = createRedisOptions(
                config({
                    REDIS_SENTINELS: sentinels,
                    REDIS_PASSWORD: 'secret',
                }),
            );
            expect(settings.description).not.toContain('secret');
            expect(settings.description).toContain('с паролем');
        });

        it('неверный адрес Sentinel — ошибка при старте', () => {
            expect(() =>
                createRedisOptions(
                    config({ REDIS_SENTINELS: '10.10.0.1:port' }),
                ),
            ).toThrow(/REDIS_SENTINELS/);
        });
    });
});
