import { DbTablesReadService } from '../services/db-tables-read.service';
import { DbTableStats } from '../lib/db-table-stats.util';
import { DbCleanupTargetEnum } from '../lib/db-cleanup-targets';

const table = (
    name: string,
    dataBytes: number,
    approxRows = 10,
): DbTableStats => ({
    name,
    engine: 'InnoDB',
    approxRows,
    dataBytes,
    indexBytes: 100,
    freeBytes: 0,
    createdAt: new Date('2024-07-22T00:00:00.000Z'),
    updatedAt: null,
});

interface RepositoryMock {
    listTables: jest.Mock<Promise<DbTableStats[]>, []>;
    newestRecordAt: jest.Mock<Promise<Date | null>, [string, string]>;
}

const makeService = (
    tables: DbTableStats[],
    newest: Date | null,
): { service: DbTablesReadService; repository: RepositoryMock } => {
    const repository: RepositoryMock = {
        listTables: jest.fn<Promise<DbTableStats[]>, []>(() =>
            Promise.resolve(tables),
        ),
        newestRecordAt: jest.fn<Promise<Date | null>, [string, string]>(() =>
            Promise.resolve(newest),
        ),
    };
    return {
        service: new DbTablesReadService(repository as never),
        repository,
    };
};

const now = new Date('2026-12-11T12:00:00.000Z');

describe('DbTablesReadService', () => {
    it('считает общий размер и помечает таблицы, которые можно очистить', async () => {
        const { service } = makeService(
            [
                table('telescope_entries', 5_000, 4_700),
                table('users', 900),
                table('telescope_entries_tags', 300, 4_600),
            ],
            new Date('2024-10-26T00:00:00.000Z'),
        );

        const result = await service.overview(now);

        expect(result.totalBytes).toBe(5_100 + 1_000 + 400);
        expect(
            result.tables.find(t => t.name === 'users')?.cleanupTarget,
        ).toBeNull();
        expect(
            result.tables.find(t => t.name === 'telescope_entries')
                ?.cleanupTarget,
        ).toBe(DbCleanupTargetEnum.TELESCOPE);
    });

    it('набор Telescope: сумма размеров и строк, дата свежести, очищать можно', async () => {
        const { service, repository } = makeService(
            [
                table('telescope_entries', 5_000, 4_700),
                table('telescope_entries_tags', 300, 4_600),
                table('users', 900),
            ],
            new Date('2024-10-26T00:00:00.000Z'),
        );

        const [telescope] = (await service.overview(now)).cleanupTargets;

        expect(telescope.totalBytes).toBe(5_100 + 400);
        expect(telescope.approxRows).toBe(9_300);
        expect(telescope.newestRecordAt).toBe('2024-10-26T00:00:00.000Z');
        expect(telescope.blockReason).toBeNull();
        expect(repository.newestRecordAt).toHaveBeenCalledWith(
            'telescope_entries',
            'created_at',
        );
    });

    it('свежая запись в Telescope — очистка запрещена', async () => {
        const { service } = makeService(
            [table('telescope_entries', 5_000)],
            new Date('2026-12-10T00:00:00.000Z'),
        );

        const target = await service.describe(
            DbCleanupTargetEnum.TELESCOPE,
            now,
        );

        expect(target.blockReason).toContain('запись снова');
    });

    it('таблиц набора нет в базе — свежесть не спрашивает, очистка запрещена', async () => {
        const { service, repository } = makeService(
            [table('users', 900)],
            null,
        );

        const target = await service.describe(
            DbCleanupTargetEnum.TELESCOPE,
            now,
        );

        expect(repository.newestRecordAt).not.toHaveBeenCalled();
        expect(target.blockReason).toBe('Таблиц набора нет в базе.');
        expect(target.totalBytes).toBe(0);
    });
});
