import {
    MemoryReportWaiters,
    notifierFor,
} from './fixtures/report-waiters.fixture';

/*
 * «Готово» всем вкладкам (7в): ответы задачи — всем сокетам, ждущим ключ, и
 * сокету самой задачи (ему — без проверки подключения, как раньше);
 * промежуточный набор не меняет, итог убирает получивших; отключившийся
 * сокет убирается при первой отправке; другой ключ не задевается.
 */

const AT = {
    app: 'kpi-report',
    domain: 'example.bitrix24.ru',
    resultKey: 'v3:result:k',
};
const OTHER = { ...AT, resultKey: 'v3:result:other' };
const PARTIAL = { event: 'kpi-report:partial', data: { requestKey: 'k' } };
const DONE = { event: 'kpi-report:done', data: { requestKey: 'k' } };

const setup = (
    connected: readonly string[] = ['tab-1', 'tab-2', 'tab-3'],
    onOtherNodes: readonly string[] = [],
) => {
    const isConnected = (id: string) => connected.includes(id);
    const ws = {
        sendToClient: jest.fn(),
        isConnected,
        isConnectedAnywhere: (id: string) =>
            Promise.resolve(isConnected(id) || onOtherNodes.includes(id)),
    };
    const waiters = new MemoryReportWaiters();
    const notifier = notifierFor(ws, waiters);
    const sentTo = () =>
        (ws.sendToClient.mock.calls as [string, { event: string }][]).map(
            ([socket, message]) => `${socket} ${message.event}`,
        );
    return { ws, waiters, notifier, sentTo };
};

describe('ReportWaitersNotifier', () => {
    it('запрос без сокета (опрос) в набор не пишется', async () => {
        const { notifier, waiters } = setup();

        await notifier.register(AT, undefined);

        expect(waiters.add).not.toHaveBeenCalled();
    });

    it('промежуточный и итог — всем ждущим ключа; итог убирает получивших, чужой ключ не задет', async () => {
        const { notifier, waiters, sentTo } = setup();
        await notifier.register(AT, 'tab-1');
        await notifier.register(AT, 'tab-2');
        await notifier.register(OTHER, 'tab-3');

        await notifier.progress(AT, 'tab-1', PARTIAL);
        expect([...waiters.of(AT)]).toEqual(['tab-1', 'tab-2']);

        await notifier.finish(AT, 'tab-1', DONE);

        expect(sentTo()).toEqual([
            'tab-1 kpi-report:partial',
            'tab-2 kpi-report:partial',
            'tab-1 kpi-report:done',
            'tab-2 kpi-report:done',
        ]);
        expect([...waiters.of(AT)]).toEqual([]);
        expect([...waiters.of(OTHER)]).toEqual(['tab-3']);
    });

    it('отключившийся сокет не получает и убирается уже на промежуточном', async () => {
        const { notifier, waiters, sentTo } = setup(['tab-1']);
        await notifier.register(AT, 'tab-1');
        await notifier.register(AT, 'tab-gone');

        await notifier.progress(AT, 'tab-1', PARTIAL);

        expect(sentTo()).toEqual(['tab-1 kpi-report:partial']);
        expect([...waiters.of(AT)]).toEqual(['tab-1']);
    });

    it('вкладка на другом узле: ответ отправлен, на промежуточном из набора не убрана', async () => {
        const { notifier, waiters, sentTo } = setup(['tab-1'], ['tab-far']);
        await notifier.register(AT, 'tab-1');
        await notifier.register(AT, 'tab-far');

        await notifier.progress(AT, 'tab-1', PARTIAL);
        expect([...waiters.of(AT)]).toEqual(['tab-1', 'tab-far']);

        await notifier.finish(AT, 'tab-1', DONE);

        expect(sentTo()).toEqual([
            'tab-1 kpi-report:partial',
            'tab-far kpi-report:partial',
            'tab-1 kpi-report:done',
            'tab-far kpi-report:done',
        ]);
        expect([...waiters.of(AT)]).toEqual([]);
    });

    it('сокету задачи ответ уходит, как раньше, без проверки подключения (где он — решает WS); из набора он уходит', async () => {
        const { notifier, waiters, sentTo } = setup(['tab-2']);
        await notifier.register(AT, 'tab-1');
        await notifier.register(AT, 'tab-2');

        await notifier.progress(AT, 'tab-1', PARTIAL);

        expect(sentTo()).toEqual([
            'tab-1 kpi-report:partial',
            'tab-2 kpi-report:partial',
        ]);
        expect([...waiters.of(AT)]).toEqual(['tab-2']);
    });

    it('сокет задачи получает ответ и без набора (сбой Redis); дважды не шлётся', async () => {
        const { notifier, waiters, sentTo } = setup();
        waiters.list.mockResolvedValueOnce([]);

        await notifier.finish(AT, 'tab-1', DONE);
        await notifier.register(AT, 'tab-1');
        await notifier.finish(AT, 'tab-1', DONE);

        expect(sentTo()).toEqual([
            'tab-1 kpi-report:done',
            'tab-1 kpi-report:done',
        ]);
    });

    it('ни сокета задачи, ни ждущих — никому', async () => {
        const { notifier, sentTo } = setup();

        await notifier.finish(AT, undefined, DONE);

        expect(sentTo()).toEqual([]);
    });
});
