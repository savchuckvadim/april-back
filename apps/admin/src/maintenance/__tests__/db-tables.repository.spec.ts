import { DbTablesRepository } from '../repositories/db-tables.repository';

interface TxMock {
    $executeRawUnsafe: jest.Mock<Promise<number>, [string]>;
}

const makeRepository = (
    failOn?: string,
): {
    repository: DbTablesRepository;
    tx: TxMock;
    transaction: jest.Mock;
    queryRawUnsafe: jest.Mock;
} => {
    const tx: TxMock = {
        $executeRawUnsafe: jest.fn((sql: string) =>
            failOn && sql.includes(failOn)
                ? Promise.reject(new Error('boom'))
                : Promise.resolve(0),
        ),
    };
    const transaction = jest.fn((run: (client: TxMock) => Promise<void>) =>
        run(tx),
    );
    const queryRawUnsafe = jest.fn(() =>
        Promise.resolve([{ newest: new Date('2024-10-26T00:00:00.000Z') }]),
    );
    const repository = new DbTablesRepository({
        $transaction: transaction,
        $queryRawUnsafe: queryRawUnsafe,
    } as never);
    return { repository, tx, transaction, queryRawUnsafe };
};

const executed = (tx: TxMock): string[] =>
    tx.$executeRawUnsafe.mock.calls.map(([sql]) => sql);

describe('DbTablesRepository', () => {
    it('снимает проверку ключей, очищает по порядку и возвращает проверку', async () => {
        const { repository, tx, transaction } = makeRepository();

        await repository.truncate(['tags', 'entries']);

        expect(executed(tx)).toEqual([
            'SET FOREIGN_KEY_CHECKS = 0',
            'TRUNCATE TABLE `tags`',
            'TRUNCATE TABLE `entries`',
            'SET FOREIGN_KEY_CHECKS = 1',
        ]);
        expect(transaction).toHaveBeenCalledWith(
            expect.any(Function),
            expect.objectContaining({ timeout: 300_000 }),
        );
    });

    it('при сбое очистки всё равно возвращает проверку ключей', async () => {
        const { repository, tx } = makeRepository('`entries`');

        await expect(repository.truncate(['tags', 'entries'])).rejects.toThrow(
            'boom',
        );
        expect(executed(tx).at(-1)).toBe('SET FOREIGN_KEY_CHECKS = 1');
    });

    it('не пускает в SQL опасное имя таблицы', async () => {
        const { repository, transaction } = makeRepository();

        await expect(repository.truncate(['users; --'])).rejects.toThrow();
        expect(transaction).not.toHaveBeenCalled();
    });

    it('берёт дату самой свежей записи по колонке', async () => {
        const { repository, queryRawUnsafe } = makeRepository();

        const newest = await repository.newestRecordAt(
            'telescope_entries',
            'created_at',
        );

        expect(newest).toEqual(new Date('2024-10-26T00:00:00.000Z'));
        expect(queryRawUnsafe).toHaveBeenCalledWith(
            'SELECT MAX(`created_at`) AS newest FROM `telescope_entries`',
        );
    });

    it('обновляет статистику одной командой по всем таблицам', async () => {
        const { repository, queryRawUnsafe } = makeRepository();

        await repository.analyze(['tags', 'entries']);

        expect(queryRawUnsafe).toHaveBeenCalledWith(
            'ANALYZE TABLE `tags`, `entries`',
        );
    });
});
