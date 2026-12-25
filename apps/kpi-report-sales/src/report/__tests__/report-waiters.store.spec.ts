import { Logger } from '@nestjs/common';
import { REPORT_WAITERS_TTL_MS } from '../constants/report-queue.const';
import { ReportWaitersStore } from '../services/report-waiters.store';

const AT = {
    app: 'kpi-report',
    domain: 'example.bitrix24.ru',
    resultKey: 'v3:result:k',
};
const KEY = 'kpi-report:waiters:kpi-report:example.bitrix24.ru:v3:result:k';
const NOW = 1_766_480_000_000;

/** Транзакция Redis: команды по цепочке, затем exec. */
interface TransactionMock {
    zadd: jest.Mock<TransactionMock, unknown[]>;
    zremrangebyscore: jest.Mock<TransactionMock, unknown[]>;
    pexpire: jest.Mock<TransactionMock, unknown[]>;
    exec: jest.Mock<Promise<unknown[]>, []>;
}

const setup = () => {
    const transaction: TransactionMock = {
        zadd: jest.fn<TransactionMock, unknown[]>(),
        zremrangebyscore: jest.fn<TransactionMock, unknown[]>(),
        pexpire: jest.fn<TransactionMock, unknown[]>(),
        exec: jest.fn(() => Promise.resolve([])),
    };
    transaction.zadd.mockImplementation(() => transaction);
    transaction.zremrangebyscore.mockImplementation(() => transaction);
    transaction.pexpire.mockImplementation(() => transaction);
    const client = {
        multi: jest.fn(() => transaction),
        zrangebyscore: jest.fn(() => Promise.resolve(['socket-1', 'socket-2'])),
        zrem: jest.fn(() => Promise.resolve(1)),
    };
    const store = new ReportWaitersStore({ getClient: () => client } as never);
    return { store, client, transaction };
};

describe('ReportWaitersStore: сокеты, ждущие ключ результата', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('запись: сокет со сроком «сейчас + TTL», протухшие вычищаются, у ключа тот же TTL', async () => {
        const { store, transaction } = setup();

        await store.add(AT, 'socket-1', NOW);

        expect(transaction.zadd).toHaveBeenCalledWith(
            KEY,
            NOW + REPORT_WAITERS_TTL_MS,
            'socket-1',
        );
        expect(transaction.zremrangebyscore).toHaveBeenCalledWith(KEY, 0, NOW);
        expect(transaction.pexpire).toHaveBeenCalledWith(
            KEY,
            REPORT_WAITERS_TTL_MS,
        );
        expect(transaction.exec).toHaveBeenCalled();
        // Срок — на все попытки задачи, как у отметки пересчёта.
        expect(REPORT_WAITERS_TTL_MS).toBe(2 * (15 * 60_000 + 30_000));
    });

    it('чтение: только те, чей срок не вышел', async () => {
        const { store, client } = setup();

        await expect(store.list(AT, NOW)).resolves.toEqual([
            'socket-1',
            'socket-2',
        ]);
        expect(client.zrangebyscore).toHaveBeenCalledWith(KEY, NOW, '+inf');
    });

    it('удаление: переданные сокеты; пустой список — без обращения к Redis', async () => {
        const { store, client } = setup();

        await store.remove(AT, []);
        expect(client.zrem).not.toHaveBeenCalled();

        await store.remove(AT, ['socket-1', 'socket-2']);
        expect(client.zrem).toHaveBeenCalledWith(KEY, 'socket-1', 'socket-2');
    });

    it('сбой Redis — не сбой отчёта: запись и удаление молча, чтение — пустой набор', async () => {
        const { store, client, transaction } = setup();
        transaction.exec.mockRejectedValue(new Error('нет связи'));
        client.zrangebyscore.mockRejectedValue(new Error('нет связи'));
        client.zrem.mockRejectedValue(new Error('нет связи'));

        await expect(store.add(AT, 'socket-1', NOW)).resolves.toBeUndefined();
        await expect(store.list(AT, NOW)).resolves.toEqual([]);
        await expect(store.remove(AT, ['socket-1'])).resolves.toBeUndefined();
    });
});
