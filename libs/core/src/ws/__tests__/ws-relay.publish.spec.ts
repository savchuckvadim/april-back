/* eslint-disable @typescript-eslint/unbound-method */
import { WS_RELAY_KIND, WS_RELAY_VERSION } from '../ws-relay.types';
import { FakeRedisBus } from './helpers/fake-redis-bus';
import {
    createNode,
    disableCluster,
    enableCluster,
    fakeSocket,
    flush,
} from './helpers/ws-test-kit';

const CHANNEL = 'ws:relay:event-sales';

describe('WsService с WS_CLUSTER=true: отправка и приём', () => {
    beforeEach(enableCluster);
    afterEach(disableCluster);

    it('локальный сокет: emit без публикации', async () => {
        const bus = new FakeRedisBus();
        const { ws } = await createNode(bus, 'a:1');
        const socket = fakeSocket('s1');
        ws.registerClient(socket);

        ws.sendToClient('s1', { event: 'e', data: { n: 1 } });
        await flush();

        expect(socket.emit).toHaveBeenCalledWith('e', { n: 1 });
        expect(bus.published).toHaveLength(0);
    });

    it('сокета нет: публикуется сообщение client с верными полями', async () => {
        const bus = new FakeRedisBus();
        const { ws } = await createNode(bus, 'a:1');

        ws.sendToClient('far', { event: 'e', userId: 7, data: { n: 1 } });
        await flush();

        expect(bus.published).toHaveLength(1);
        expect(bus.published[0].channel).toBe(CHANNEL);
        expect(JSON.parse(bus.published[0].message)).toEqual({
            v: WS_RELAY_VERSION,
            from: 'a:1',
            kind: WS_RELAY_KIND.CLIENT,
            target: 'far',
            event: 'e',
            data: { n: 1 },
        });
    });

    it('emitToClient без локального сокета тоже пересылается', async () => {
        const bus = new FakeRedisBus();
        const { ws } = await createNode(bus, 'a:1');

        ws.emitToClient('far', 'e', 5);
        await flush();

        expect(JSON.parse(bus.published[0].message)).toMatchObject({
            kind: 'client',
            target: 'far',
            data: 5,
        });
    });

    it('входящее client: своему сокету — emit, чужому — ничего', async () => {
        const bus = new FakeRedisBus();
        const a = await createNode(bus, 'a:1');
        const b = await createNode(bus, 'b:1');
        const socket = fakeSocket('s1');
        a.ws.registerClient(socket);

        b.ws.sendToClient('unknown', { event: 'e', data: 1 });
        await flush();

        expect(socket.emit).not.toHaveBeenCalled();
    });

    it('собственное сообщение игнорируется', async () => {
        const bus = new FakeRedisBus();
        const a = await createNode(bus, 'a:1');
        const socket = fakeSocket('s1');
        a.ws.registerClient(socket);

        const own = JSON.stringify({
            v: WS_RELAY_VERSION,
            from: 'a:1',
            kind: 'client',
            target: 's1',
            event: 'e',
            data: 1,
        });
        bus.injectRaw(CHANNEL, own);

        expect(socket.emit).not.toHaveBeenCalled();
    });

    it('комната: локальный emit и публикация; входящее room раздаётся своим', async () => {
        const bus = new FakeRedisBus();
        const a = await createNode(bus, 'a:1');
        const b = await createNode(bus, 'b:1');

        a.ws.emitToRoom('r1', 'presence', { online: 2 });
        await flush();

        expect(a.srv.to).toHaveBeenCalledWith('r1');
        expect(a.srv.toEmit).toHaveBeenCalledTimes(1);
        expect(JSON.parse(bus.published[0].message)).toMatchObject({
            kind: 'room',
            target: 'r1',
            event: 'presence',
        });
        expect(b.srv.to).toHaveBeenCalledWith('r1');
        expect(b.srv.toEmit).toHaveBeenCalledWith('presence', { online: 2 });
    });

    it('all: локальный emit, публикация и раздача чужим', async () => {
        const bus = new FakeRedisBus();
        const a = await createNode(bus, 'a:1');
        const b = await createNode(bus, 'b:1');

        a.ws.broadcast('news', 'hi');
        await flush();

        expect(a.srv.emit).toHaveBeenCalledTimes(1);
        expect(a.srv.emit).toHaveBeenCalledWith('news', 'hi');
        expect(JSON.parse(bus.published[0].message)).toMatchObject({
            kind: 'all',
        });
        expect(b.srv.emit).toHaveBeenCalledTimes(1);
        expect(b.srv.emit).toHaveBeenCalledWith('news', 'hi');
    });

    it('ошибка публикации не выбрасывается из sendToClient', async () => {
        const bus = new FakeRedisBus();
        const { ws } = await createNode(bus, 'a:1');
        bus.failCommands = true;

        expect(() => ws.sendToClient('far', { event: 'e' })).not.toThrow();
        await flush();
    });
});
