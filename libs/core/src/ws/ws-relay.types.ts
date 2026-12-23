/** Формат сообщения, которое экземпляры пересылают друг другу через Redis. */

export const WS_RELAY_VERSION = 1;

export const WS_RELAY_KIND = {
    /** Одному сокету по его id */
    CLIENT: 'client',
    /** Всем сокетам комнаты */
    ROOM: 'room',
    /** Всем сокетам */
    ALL: 'all',
} as const;

export type WsRelayKind = (typeof WS_RELAY_KIND)[keyof typeof WS_RELAY_KIND];

interface WsRelayBase {
    v: typeof WS_RELAY_VERSION;
    /** Идентификатор экземпляра-отправителя */
    from: string;
    event: string;
    data?: unknown;
}

export interface WsRelayClientMessage extends WsRelayBase {
    kind: typeof WS_RELAY_KIND.CLIENT;
    /** id сокета */
    target: string;
}

export interface WsRelayRoomMessage extends WsRelayBase {
    kind: typeof WS_RELAY_KIND.ROOM;
    /** Имя комнаты */
    target: string;
}

export interface WsRelayAllMessage extends WsRelayBase {
    kind: typeof WS_RELAY_KIND.ALL;
}

export type WsRelayMessage =
    | WsRelayClientMessage
    | WsRelayRoomMessage
    | WsRelayAllMessage;

/** То, что передаёт вызывающий: версию и отправителя сервис добавит сам. */
export type WsRelayOutgoing =
    | Omit<WsRelayClientMessage, 'v' | 'from'>
    | Omit<WsRelayRoomMessage, 'v' | 'from'>
    | Omit<WsRelayAllMessage, 'v' | 'from'>;

export type WsRelayHandler = (message: WsRelayMessage) => void;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Разбор строки из Redis. Любая неполадка (не JSON, чужая версия, нет полей) —
 * null: такое сообщение молча пропускается.
 */
export const parseWsRelayMessage = (raw: string): WsRelayMessage | null => {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!isRecord(parsed) || parsed.v !== WS_RELAY_VERSION) {
        return null;
    }
    const { from, event, data, kind, target } = parsed;
    if (typeof from !== 'string' || typeof event !== 'string') {
        return null;
    }
    const base = { v: WS_RELAY_VERSION, from, event, data } as const;
    if (kind === WS_RELAY_KIND.ALL) {
        return { ...base, kind };
    }
    if (
        (kind === WS_RELAY_KIND.CLIENT || kind === WS_RELAY_KIND.ROOM) &&
        typeof target === 'string'
    ) {
        return { ...base, kind, target };
    }
    return null;
};
