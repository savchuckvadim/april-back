/* eslint-disable @typescript-eslint/unbound-method */
import { FakeRedisBus } from './helpers/fake-redis-bus';
import {
    createNode,
    disableCluster,
    fakeSocket,
    flush,
} from './helpers/ws-test-kit';

describe('WsService без флага WS_CLUSTER', () => {
    beforeEach(disableCluster);
    afterEach(disableCluster);

    it('не создаёт клиентов Redis и ничего не публикует', async () => {
        const bus = new FakeRedisBus();
        const { ws, relay, srv } = await createNode(bus, 'a:1');
        const publish = jest.spyOn(relay, 'publish');

        ws.sendToClient('nobody', { event: 'e', data: 1 });
        ws.emitToClient('nobody', 'e', 1);
        ws.emitToRoom('room', 'e', 1);
        ws.emitToAll('e', 1);
        ws.broadcast('e', 1);
        ws.registerClient(fakeSocket('s1'));
        ws.removeClient('s1');
        await flush();

        expect(bus.clientsCreated).toBe(0);
        expect(publish).not.toHaveBeenCalled();
        expect(bus.published).toHaveLength(0);
        expect(bus.store.size).toBe(0);
        expect(srv.toEmit).toHaveBeenCalledWith('e', 1);
        expect(srv.emit).toHaveBeenCalledTimes(2);
    });

    it('локальная отправка работает как раньше', async () => {
        const { ws } = await createNode(new FakeRedisBus(), 'a:1');
        const socket = fakeSocket('s1');
        ws.registerClient(socket);

        ws.sendToClient('s1', { event: 'progress', userId: 5, data: { x: 1 } });

        expect(socket.emit).toHaveBeenCalledWith('progress', { x: 1 });
    });

    it('isConnectedAnywhere смотрит только локально', async () => {
        const { ws } = await createNode(new FakeRedisBus(), 'a:1');
        ws.registerClient(fakeSocket('s1'));

        await expect(ws.isConnectedAnywhere('s1')).resolves.toBe(true);
        await expect(ws.isConnectedAnywhere('other')).resolves.toBe(false);
    });
});
