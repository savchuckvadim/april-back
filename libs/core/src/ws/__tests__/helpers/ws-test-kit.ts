import { ConfigService } from '@nestjs/config';
import { Server, Socket } from 'socket.io';
import { setProcessAppName } from '../../../call-context/process-app-name';
import { WS_CLUSTER_ENV } from '../../ws-relay.config';
import { WsRelayService } from '../../ws-relay.service';
import { WsService } from '../../ws.service';
import { FakeRedisBus } from './fake-redis-bus';

export interface FakeSocket {
    id: string;
    connected: boolean;
    emit: jest.Mock;
}

export const fakeSocket = (id: string): Socket => {
    const socket: FakeSocket = { id, connected: true, emit: jest.fn() };
    return socket as unknown as Socket;
};

export interface FakeServer {
    server: Server;
    emit: jest.Mock;
    toEmit: jest.Mock;
    to: jest.Mock;
}

export const fakeServer = (): FakeServer => {
    const toEmit = jest.fn();
    const to = jest.fn(() => ({ emit: toEmit }));
    const emit = jest.fn();
    const server = {
        emit,
        to,
        sockets: { sockets: new Map<string, Socket>() },
    } as unknown as Server;
    return { server, emit, toEmit, to };
};

export interface Node {
    relay: WsRelayService;
    ws: WsService;
    srv: FakeServer;
}

/** Экземпляр приложения: свой relay с id и свой WsService на общей шине. */
export const createNode = async (
    bus: FakeRedisBus,
    instanceId: string,
    appName = 'event-sales',
): Promise<Node> => {
    setProcessAppName(appName);
    const relay = new WsRelayService(
        new ConfigService(),
        bus.factory,
        instanceId,
    );
    const ws = new WsService(relay);
    const srv = fakeServer();
    ws.setServer(srv.server);
    await relay.onModuleInit();
    return { relay, ws, srv };
};

export const enableCluster = (): void => {
    process.env[WS_CLUSTER_ENV] = 'true';
};

export const disableCluster = (): void => {
    delete process.env[WS_CLUSTER_ENV];
    setProcessAppName('');
};

/** Дождаться завершения «забытых» промисов (void publish). */
export const flush = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) {
        await Promise.resolve();
    }
};
