// redis.config.ts
import { ConfigService } from '@nestjs/config';
import { RedisOptions } from 'ioredis';
import {
    REDIS_SENTINEL_DEFAULT_MASTER,
    parseRedisSentinels,
    reconnectOnReadonly,
} from './redis-sentinel.util';

export const REDIS_CONNECTION_MODE = {
    /** Один Redis: REDIS_URL или REDIS_HOST/REDIS_PORT — как на нынешнем проде */
    SINGLE: 'single',
    /** Через Sentinel (REDIS_SENTINELS) — отказоустойчивая схема, infra/ha */
    SENTINEL: 'sentinel',
} as const;

export type RedisConnectionMode =
    (typeof REDIS_CONNECTION_MODE)[keyof typeof REDIS_CONNECTION_MODE];

/** Куда и как подключаться к Redis — общее для RedisService и очередей Bull. */
export interface RedisConnectionSettings {
    mode: RedisConnectionMode;
    /** REDIS_URL, только в режиме одного Redis; ioredis и Bull принимают строку сами */
    url?: string;
    /** Настройки ioredis: адрес одного Redis или список Sentinel */
    options: RedisOptions;
    /** Для журнала: куда подключаемся, без паролей */
    description: string;
}

const MAX_RETRIES_PER_REQUEST = 3;
const CONNECT_TIMEOUT_MS = 10000;

const DEFAULT_HOST = 'redis';
const DEFAULT_PORT = '6379';

const baseOptions = (): RedisOptions => ({
    maxRetriesPerRequest: MAX_RETRIES_PER_REQUEST,
    connectTimeout: CONNECT_TIMEOUT_MS,
});

/**
 * Режим одного Redis — без изменений против прежнего поведения (в том числе пустой
 * REDIS_HOST остаётся пустым, как раньше). Пароль здесь
 * намеренно не передаём: на нынешнем проде Redis без пароля, и попытка входа
 * с паролем закончилась бы ошибкой.
 */
const singleSettings = (
    configService: ConfigService,
): RedisConnectionSettings => {
    const url = configService.get<string>('REDIS_URL');
    if (url) {
        return {
            mode: REDIS_CONNECTION_MODE.SINGLE,
            url,
            options: baseOptions(),
            description: 'один Redis по REDIS_URL',
        };
    }
    const host = configService.get<string>('REDIS_HOST') ?? DEFAULT_HOST;
    const port = parseInt(
        configService.get<string>('REDIS_PORT') ?? DEFAULT_PORT,
        10,
    );
    return {
        mode: REDIS_CONNECTION_MODE.SINGLE,
        options: { ...baseOptions(), host, port },
        description: `один Redis ${host}:${port}`,
    };
};

/**
 * Настройки подключения к Redis из окружения.
 * REDIS_SENTINELS задан — через Sentinel (REDIS_SENTINEL_MASTER, REDIS_PASSWORD),
 * REDIS_URL и REDIS_HOST тогда не используются. Пустой — один Redis, как раньше.
 */
export function createRedisOptions(
    configService: ConfigService,
): RedisConnectionSettings {
    const sentinels = parseRedisSentinels(
        configService.get<string>('REDIS_SENTINELS'),
    );
    if (sentinels.length === 0) {
        return singleSettings(configService);
    }
    const name =
        configService.get<string>('REDIS_SENTINEL_MASTER')?.trim() ||
        REDIS_SENTINEL_DEFAULT_MASTER;
    const password = configService.get<string>('REDIS_PASSWORD') || undefined;
    return {
        mode: REDIS_CONNECTION_MODE.SENTINEL,
        options: {
            ...baseOptions(),
            sentinels,
            name,
            password,
            reconnectOnError: reconnectOnReadonly,
            // Слушать у Sentinel объявление о смене главного и сразу переподключаться.
            // Без этого ioredis узнаёт о смене, только когда прежний главный сам
            // закроет соединения, а зависший или пропавший сервер этого не сделает:
            // 26.12.2026 при паузе главного Redis запросы на всех узлах висели всю
            // паузу, пока он не вернулся; клиент с этой настройкой продолжил через
            // 9 с, после смены главного. Цена — по соединению к каждому Sentinel
            // на каждое соединение Redis.
            failoverDetector: true,
        },
        description: `Redis через Sentinel (${sentinels.length} адр.), группа «${name}»${password ? ', с паролем' : ''}`,
    };
}
