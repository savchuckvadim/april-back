import { hostname } from 'node:os';

/**
 * Пересылка WebSocket-сообщений между серверами через Redis (несколько узлов
 * одного приложения). Без флага ничего не меняется: всё работает внутри процесса.
 */

/** Флаг: 'true' — включено. Пусто — WebSocket работает как раньше, только локально. */
export const WS_CLUSTER_ENV = 'WS_CLUSTER';

/** Включена ли пересылка между серверами. */
export const isWsClusterEnabled = (): boolean =>
    process.env[WS_CLUSTER_ENV] === 'true';

/** Срок жизни отметки «сокет подключён», секунд. */
export const WS_PRESENCE_TTL_SEC = 90;

/** Как часто продлевать отметки локальных сокетов, мс (втрое чаще срока жизни). */
export const WS_PRESENCE_REFRESH_MS = 30_000;

/** Канал пересылки: свой у каждого приложения (Redis общий, комнаты могут совпасть). */
export const wsRelayChannel = (appName: string): string =>
    `ws:relay:${appName}`;

/** Ключ отметки присутствия сокета. */
export const wsPresenceKey = (appName: string, socketId: string): string =>
    `ws:conn:${appName}:${socketId}`;

/** Идентификатор экземпляра: узел + процесс (на одном сервере их может быть несколько). */
export const computeWsInstanceId = (): string =>
    `${process.env.NODE_ID || hostname()}:${process.pid}`;
