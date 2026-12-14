/** Порт Sentinel по умолчанию, если в адресе он не указан. */
export const REDIS_SENTINEL_DEFAULT_PORT = 26379;

/** Имя группы в Sentinel по умолчанию — как в infra/ha/cluster (sentinel monitor april …). */
export const REDIS_SENTINEL_DEFAULT_MASTER = 'april';

const MAX_PORT = 65535;

/** Начало ответа Redis, когда команда записи пришла на реплику. */
const READONLY_ERROR_PREFIX = 'READONLY';

/** ioredis: переподключиться и повторить команду, которая получила ошибку. */
const RECONNECT_AND_RESEND = 2;

export interface RedisSentinelAddress {
    host: string;
    port: number;
}

const parseAddress = (entry: string): RedisSentinelAddress => {
    const [host, portText, ...rest] = entry.split(':');
    const port =
        portText === undefined ? REDIS_SENTINEL_DEFAULT_PORT : Number(portText);
    if (
        !host ||
        rest.length > 0 ||
        !Number.isInteger(port) ||
        port < 1 ||
        port > MAX_PORT
    ) {
        throw new Error(
            `REDIS_SENTINELS: неверный адрес «${entry}» — ожидается host:port через запятую`,
        );
    }
    return { host, port };
};

/**
 * Адреса Sentinel из REDIS_SENTINELS: «10.10.0.1:26379,10.10.0.2:26379,10.10.0.3».
 * Без порта — 26379. Пустая строка — пустой список (режим Sentinel выключен).
 * Неверный адрес — исключение: лучше не запуститься, чем молча работать без Redis.
 */
export const parseRedisSentinels = (
    raw: string | undefined,
): RedisSentinelAddress[] =>
    (raw ?? '')
        .split(',')
        .map(entry => entry.trim())
        .filter(entry => entry.length > 0)
        .map(parseAddress);

/**
 * После смены главного Redis уже открытое соединение может остаться на понижённом узле:
 * записи получают READONLY. Тогда ioredis переподключается (Sentinel назовёт нового
 * главного) и повторяет команду.
 */
export const reconnectOnReadonly = (error: Error): boolean | 2 =>
    error.message.startsWith(READONLY_ERROR_PREFIX)
        ? RECONNECT_AND_RESEND
        : false;
