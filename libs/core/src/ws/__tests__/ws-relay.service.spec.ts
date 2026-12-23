/* eslint-disable @typescript-eslint/unbound-method */
import { setProcessAppName } from '../../call-context/process-app-name';
import { WS_RELAY_VERSION } from '../ws-relay.types';
import { FakeRedisBus } from './helpers/fake-redis-bus';
import {
    createNode,
    disableCluster,
    enableCluster,
    fakeSocket,
    flush,
} from './helpers/ws-test-kit';

describe('WsRelayService: разбор сообщений и каналы', () => {
    beforeEach(enableCluster);
    afterEach(disableCluster);

    it.each([
        ['не JSON', 'garbage{'],
        [
            'не та версия',
            JSON.stringify({ v: 2, from: 'x', kind: 'all', event: 'e' }),
        ],
        ['нет полей', JSON.stringify({ v: WS_RELAY_VERSION })],
        [
            'client без target',
            JSON.stringify({ v: 1, from: 'x', kind: 'client', event: 'e' }),
        ],
        [
            'неизвестный вид',
            JSON.stringify({ v: 1, from: 'x', kind: 'zzz', event: 'e' }),
        ],
        ['не объект', '42'],
    ])(
        'битое сообщение (%s) ничего не шлёт и не бросает',
        async (_name, raw) => {
            const bus = new FakeRedisBus();
            const a = await createNode(bus, 'a:1');
            const socket = fakeSocket('s1');
            a.ws.registerClient(socket);

            expect(() =>
                bus.injectRaw('ws:relay:event-sales', raw),
            ).not.toThrow();

            expect(socket.emit).not.toHaveBeenCalled();
            expect(a.srv.emit).not.toHaveBeenCalled();
            expect(a.srv.to).not.toHaveBeenCalled();
        },
    );

    it('без имени приложения при включённом флаге — понятная ошибка на старте', async () => {
        const bus = new FakeRedisBus();
        await expect(createNode(bus, 'a:1', '')).rejects.toThrow(
            /WS_CLUSTER включён, но не задано имя приложения/,
        );
        expect(bus.clientsCreated).toBe(0);
    });

    it('каналы разных приложений не пересекаются', async () => {
        const bus = new FakeRedisBus();
        const sales = await createNode(bus, 'a:1', 'event-sales');
        const kpi = await createNode(bus, 'b:1', 'kpi-report-sales');
        const kpiSocket = fakeSocket('s1');
        kpi.ws.registerClient(kpiSocket);

        sales.ws.sendToClient('s1', { event: 'e', data: 1 });
        sales.ws.emitToRoom('r', 'e', 1);
        await flush();

        expect(
            bus.published.every(p => p.channel === 'ws:relay:event-sales'),
        ).toBe(true);
        expect(kpiSocket.emit).not.toHaveBeenCalled();
        expect(kpi.srv.to).not.toHaveBeenCalled();
        await expect(kpi.ws.isConnectedAnywhere('s1')).resolves.toBe(true);
        expect([...bus.store.keys()]).toEqual(['ws:conn:kpi-report-sales:s1']);
    });

    it('закрывает оба клиента Redis при остановке', async () => {
        const bus = new FakeRedisBus();
        const a = await createNode(bus, 'a:1');

        await a.relay.onModuleDestroy();

        expect(bus.quitCalls).toBe(2);
        setProcessAppName('');
    });
});
