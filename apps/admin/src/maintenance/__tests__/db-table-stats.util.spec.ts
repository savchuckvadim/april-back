import {
    cleanupBlockReason,
    mapTableStats,
    toNumber,
    totalBytes,
} from '../lib/db-table-stats.util';
import {
    assertSafeIdentifier,
    DB_CLEANUP_TARGETS,
    DbCleanupTargetEnum,
    isDbCleanupTarget,
} from '../lib/db-cleanup-targets';

describe('db-table-stats.util', () => {
    it('переводит bigint и пустые значения драйвера в числа', () => {
        expect(toNumber(5_000_000_000n)).toBe(5_000_000_000);
        expect(toNumber(12)).toBe(12);
        expect(toNumber(null)).toBe(0);
        expect(toNumber(undefined)).toBe(0);
    });

    it('собирает сведения о таблице из строки information_schema', () => {
        const stats = mapTableStats({
            name: 'telescope_entries',
            engine: 'InnoDB',
            approx_rows: 4_700_000n,
            data_bytes: 5_000n,
            index_bytes: 600n,
            free_bytes: null,
            created_at: null,
            updated_at: null,
        });
        expect(stats.approxRows).toBe(4_700_000);
        expect(stats.freeBytes).toBe(0);
        expect(totalBytes(stats)).toBe(5_600);
    });

    describe('cleanupBlockReason', () => {
        const now = new Date('2026-12-11T12:00:00.000Z');

        it('пустая таблица — очищать можно', () => {
            expect(cleanupBlockReason(null, 30, now)).toBeNull();
        });

        it('записи двухлетней давности — очищать можно', () => {
            const newest = new Date('2024-10-26T18:00:00.000Z');
            expect(cleanupBlockReason(newest, 30, now)).toBeNull();
        });

        it('ровно на пороге — очищать можно', () => {
            const newest = new Date('2026-11-11T12:00:00.000Z');
            expect(cleanupBlockReason(newest, 30, now)).toBeNull();
        });

        it('свежая запись — очистка запрещена с объяснением', () => {
            const newest = new Date('2026-12-10T12:00:00.000Z');
            expect(cleanupBlockReason(newest, 30, now)).toContain('1 дн.');
        });
    });
});

describe('db-cleanup-targets', () => {
    it('пропускает обычные имена таблиц', () => {
        expect(assertSafeIdentifier('telescope_entries')).toBe(
            'telescope_entries',
        );
    });

    it.each(['a`; DROP TABLE users; --', 'Users', 'a b', ''])(
        'не пропускает «%s» в SQL',
        name => {
            expect(() => assertSafeIdentifier(name)).toThrow();
        },
    );

    it('все имена в перечне безопасны, дата свежести берётся из таблицы набора', () => {
        for (const target of Object.values(DbCleanupTargetEnum)) {
            const config = DB_CLEANUP_TARGETS[target];
            config.tables.forEach(assertSafeIdentifier);
            assertSafeIdentifier(config.freshness.column);
            expect(config.tables).toContain(config.freshness.table);
        }
    });

    it('Telescope: сначала таблица тегов, потом записи', () => {
        const { tables } = DB_CLEANUP_TARGETS[DbCleanupTargetEnum.TELESCOPE];
        expect(tables.indexOf('telescope_entries_tags')).toBeLessThan(
            tables.indexOf('telescope_entries'),
        );
    });

    it('узнаёт ключ очистки только из перечня', () => {
        expect(isDbCleanupTarget('telescope')).toBe(true);
        expect(isDbCleanupTarget('users')).toBe(false);
    });
});
