import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { createRedisOptions } from '../redis/redis.config';

/** Что нужно сервису пересылки от клиента Redis для публикации и отметок. */
export interface WsRelayPipeline {
    set(key: string, value: string, mode: 'EX', ttlSec: number): unknown;
    exec(): Promise<unknown>;
}

export interface WsRelayPubClient {
    publish(channel: string, message: string): Promise<number>;
    set(
        key: string,
        value: string,
        mode: 'EX',
        ttlSec: number,
    ): Promise<unknown>;
    del(key: string): Promise<number>;
    exists(key: string): Promise<number>;
    pipeline(): WsRelayPipeline;
    quit(): Promise<unknown>;
}

/** Клиент подписки: в этом режиме другие команды Redis ему недоступны. */
export interface WsRelaySubClient {
    subscribe(channel: string): Promise<unknown>;
    on(
        event: 'message',
        listener: (channel: string, message: string) => void,
    ): unknown;
    quit(): Promise<unknown>;
}

export interface WsRelayClients {
    pub: WsRelayPubClient;
    sub: WsRelaySubClient;
}

export type WsRelayClientFactory = (
    configService: ConfigService,
) => WsRelayClients;

/** Токены провайдеров: в тестах подменяются заглушками. */
export const WS_RELAY_CLIENT_FACTORY = 'WS_RELAY_CLIENT_FACTORY';
export const WS_RELAY_INSTANCE_ID = 'WS_RELAY_INSTANCE_ID';

const logger = new Logger('WsRelayClients');

const connect = (configService: ConfigService, role: string): Redis => {
    const settings = createRedisOptions(configService);
    const client = settings.url
        ? new Redis(settings.url, settings.options)
        : new Redis(settings.options);
    client.on('error', err =>
        logger.warn(`Redis (${role}) ошибка: ${err.message}`),
    );
    return client;
};

/** Настоящая фабрика: два отдельных соединения с тем же Redis, что и у остальных. */
export const createWsRelayClients: WsRelayClientFactory = configService => ({
    pub: connect(configService, 'pub'),
    sub: connect(configService, 'sub'),
});
