/* eslint-disable @typescript-eslint/unbound-method */
import { FakeRedisBus } from './helpers/fake-redis-bus';
import {
    createNode,
    disableCluster,
    enableCluster,
    fakeSocket,
    flush,
} from './helpers/ws-test-kit';

describe('Два экземпляра WsService на одной шине', () => {
    beforeEach(enableCluster);
    afterEach(disableCluster);

    it('sendToClient на B доставляется сокету на A ровно один раз', async () => {
        const bus = new FakeRedisBus();
        const a = await createNode(bus, 'srv-a:1');
        const b = await createNode(bus, 'srv-b:1');
        const socket = fakeSocket('s1');
        a.ws.registerClient(socket);

        b.ws.sendToClient('s1', {
            event: 'user-report:progress',
            userId: 3,
            data: { rows: [1, 2] },
        });
        await flush();

        expect(socket.emit).toHaveBeenCalledTimes(1);
        expect(socket.emit).toHaveBeenCalledWith('user-report:progress', {
            rows: [1, 2],
        });
    });

    it('комната: сообщение с B попадает в комнату на A', async () => {
        const bus = new FakeRedisBus();
        const a = await createNode(bus, 'srv-a:1');
        const b = await createNode(bus, 'srv-b:1');

        b.ws.emitToRoom('share:1', 'presence', { online: 1 });
        await flush();

        expect(a.srv.to).toHaveBeenCalledWith('share:1');
        expect(a.srv.toEmit).toHaveBeenCalledTimes(1);
        expect(a.srv.toEmit).toHaveBeenCalledWith('presence', { online: 1 });
    });

    it('isConnectedAnywhere на B видит сокет с A и перестаёт после отключения', async () => {
        const bus = new FakeRedisBus();
        const a = await createNode(bus, 'srv-a:1');
        const b = await createNode(bus, 'srv-b:1');
        a.ws.registerClient(fakeSocket('s1'));
        await flush();

        await expect(b.ws.isConnectedAnywhere('s1')).resolves.toBe(true);

        a.ws.removeClient('s1');
        await flush();

        await expect(b.ws.isConnectedAnywhere('s1')).resolves.toBe(false);
    });
});
