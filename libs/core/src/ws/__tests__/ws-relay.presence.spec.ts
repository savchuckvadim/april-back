import { FakeRedisBus } from './helpers/fake-redis-bus';
import {
    createNode,
    disableCluster,
    enableCluster,
    fakeSocket,
    flush,
} from './helpers/ws-test-kit';

describe('Присутствие сокетов в Redis', () => {
    beforeEach(enableCluster);
    afterEach(() => {
        jest.useRealTimers();
        disableCluster();
    });

    it('отметка при регистрации и удаление при отключении', async () => {
        const bus = new FakeRedisBus();
        const { ws } = await createNode(bus, 'a:1');

        ws.registerClient(fakeSocket('s1'));
        await flush();
        expect(bus.store.get('ws:conn:event-sales:s1')).toBe('a:1');
        expect(bus.ttl.get('ws:conn:event-sales:s1')).toBe(90);

        ws.removeClient('s1');
        await flush();
        expect(bus.store.has('ws:conn:event-sales:s1')).toBe(false);
    });

    it('продление по таймеру одним pipeline; после остановки не идёт', async () => {
        jest.useFakeTimers();
        const bus = new FakeRedisBus();
        const { ws, relay } = await createNode(bus, 'a:1');
        ws.registerClient(fakeSocket('s1'));
        ws.registerClient(fakeSocket('s2'));
        await flush();
        bus.store.clear();

        await jest.advanceTimersByTimeAsync(30_000);

        expect(bus.pipelines).toHaveLength(1);
        expect(bus.pipelines[0].sort()).toEqual([
            'ws:conn:event-sales:s1',
            'ws:conn:event-sales:s2',
        ]);
        expect(bus.store.size).toBe(2);

        await relay.onModuleDestroy();
        await jest.advanceTimersByTimeAsync(90_000);
        expect(bus.pipelines).toHaveLength(1);
    });

    it('isConnectedAnywhere: локальный, ключ есть, ключа нет, ошибка Redis', async () => {
        const bus = new FakeRedisBus();
        const { ws } = await createNode(bus, 'a:1');
        ws.registerClient(fakeSocket('local'));

        await expect(ws.isConnectedAnywhere('local')).resolves.toBe(true);

        bus.store.set('ws:conn:event-sales:remote', 'b:1');
        await expect(ws.isConnectedAnywhere('remote')).resolves.toBe(true);

        await expect(ws.isConnectedAnywhere('gone')).resolves.toBe(false);

        bus.failCommands = true;
        await expect(ws.isConnectedAnywhere('gone')).resolves.toBe(true);
    });

    it('ошибка Redis при отметках не выбрасывается', async () => {
        const bus = new FakeRedisBus();
        const { ws } = await createNode(bus, 'a:1');
        bus.failCommands = true;

        expect(() => ws.registerClient(fakeSocket('s1'))).not.toThrow();
        expect(() => ws.removeClient('s1')).not.toThrow();
        await flush();
    });
});
