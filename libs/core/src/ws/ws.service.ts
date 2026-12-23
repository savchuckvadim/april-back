import { Injectable, Logger } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { WsRelayService } from './ws-relay.service';
import {
    WS_RELAY_KIND,
    WsRelayMessage,
    WsRelayOutgoing,
} from './ws-relay.types';

/** Сообщение одному сокету: событие и данные; лишние поля (userId и т.п.) допустимы. */
export interface WsClientPayload {
    event: string;
    data?: unknown;
    [extra: string]: unknown;
}

@Injectable()
export class WsService {
    private readonly logger = new Logger(WsService.name);
    private server: Server;
    private clients = new Map<string, Socket>();

    constructor(private readonly relay: WsRelayService) {
        relay.onMessage(message => this.deliverRelayed(message));
        relay.setLocalSocketsProvider(() => this.clients.keys());
    }

    registerClient(client: Socket) {
        this.clients.set(client.id, client);
        if (this.relay.isEnabled()) {
            void this.relay.markConnected(client.id);
        }
    }

    removeClient(clientId: string) {
        this.clients.delete(clientId);
        if (this.relay.isEnabled()) {
            void this.relay.markDisconnected(clientId);
        }
    }

    setServer(server: Server) {
        this.server = server;
    }

    sendToClient(socketId: string, payload: WsClientPayload) {
        const client = this.clients.get(socketId);
        this.logger.debug(
            `sendToClient ${socketId} ${payload?.event} ${client ? 'local' : 'absent'}`,
        );
        if (client) {
            client.emit(payload?.event, payload?.data);
            return;
        }
        this.relayToClient(socketId, payload?.event, payload?.data);
    }

    broadcast(event: string, data: unknown) {
        this.emitToAll(event, data);
    }

    emitToAll(event: string, payload: unknown) {
        this.server?.emit(event, payload);
        this.publishIfEnabled({
            kind: WS_RELAY_KIND.ALL,
            event,
            data: payload,
        });
    }

    emitToClient(clientId: string, event: string, payload: unknown) {
        const client = this.server?.sockets.sockets.get(clientId);
        if (client) {
            client.emit(event, payload);
            return;
        }
        this.relayToClient(clientId, event, payload);
    }

    /**
     * Эмит в комнату socket.io. Комнаты ортогональны адресным sendToClient/emitToClient.
     * Используется presence публичных ссылок: владелец подписан на свою комнату
     * (room:join), бэк пушит туда изменения онлайна. С WS_CLUSTER=true сообщение
     * дополнительно уходит остальным экземплярам и раздаётся их участникам комнаты.
     */
    emitToRoom(room: string, event: string, data: unknown) {
        this.server?.to(room).emit(event, data);
        this.publishIfEnabled({
            kind: WS_RELAY_KIND.ROOM,
            target: room,
            event,
            data,
        });
    }

    /** Только этот экземпляр (синхронно). Для всего кластера — isConnectedAnywhere. */
    isConnected(socketId: string): boolean {
        const client = this.clients.get(socketId);
        return !!(client && client.connected);
    }

    /** Сокет подключён к этому или другому экземпляру. */
    async isConnectedAnywhere(socketId: string): Promise<boolean> {
        if (this.isConnected(socketId)) {
            return true;
        }
        if (!this.relay.isEnabled()) {
            return false;
        }
        return this.relay.isConnectedElsewhere(socketId);
    }

    private relayToClient(socketId: string, event: string, data: unknown) {
        this.publishIfEnabled({
            kind: WS_RELAY_KIND.CLIENT,
            target: socketId,
            event,
            data,
        });
    }

    private publishIfEnabled(message: WsRelayOutgoing) {
        if (this.relay.isEnabled()) {
            void this.relay.publish(message);
        }
    }

    /** Сообщение от другого экземпляра: раздаём своим сокетам. */
    private deliverRelayed(message: WsRelayMessage) {
        switch (message.kind) {
            case WS_RELAY_KIND.CLIENT:
                this.clients
                    .get(message.target)
                    ?.emit(message.event, message.data);
                return;
            case WS_RELAY_KIND.ROOM:
                this.server
                    ?.to(message.target)
                    .emit(message.event, message.data);
                return;
            case WS_RELAY_KIND.ALL:
                this.server?.emit(message.event, message.data);
                return;
        }
    }
}
