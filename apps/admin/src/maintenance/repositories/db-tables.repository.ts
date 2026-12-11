import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/core/prisma';
import { assertSafeIdentifier } from '../lib/db-cleanup-targets';
import {
    DbTableStats,
    mapTableStats,
    RawTableStats,
} from '../lib/db-table-stats.util';

/**
 * TRUNCATE большой таблицы удаляет файл на диске — это секунды, но не
 * пять (дефолтный предел интерактивной транзакции Prisma).
 */
const TRUNCATE_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Весь сырой SQL раздела «База данных» в одном месте.
 * Имена таблиц приходят только из закрытого перечня и дополнительно
 * проверяются {@link assertSafeIdentifier}.
 */
@Injectable()
export class DbTablesRepository {
    constructor(private readonly prisma: PrismaService) {}

    /** Таблицы текущей базы, самые большие сверху. */
    async listTables(): Promise<DbTableStats[]> {
        const rows = await this.prisma.$queryRaw<RawTableStats[]>`
            SELECT TABLE_NAME AS name,
                   ENGINE AS engine,
                   TABLE_ROWS AS approx_rows,
                   DATA_LENGTH AS data_bytes,
                   INDEX_LENGTH AS index_bytes,
                   DATA_FREE AS free_bytes,
                   CREATE_TIME AS created_at,
                   UPDATE_TIME AS updated_at
            FROM information_schema.TABLES
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
            ORDER BY (DATA_LENGTH + INDEX_LENGTH) DESC`;
        return rows.map(mapTableStats);
    }

    /** Дата самой свежей записи (по индексированной колонке). */
    async newestRecordAt(table: string, column: string): Promise<Date | null> {
        const sql =
            `SELECT MAX(\`${assertSafeIdentifier(column)}\`) AS newest ` +
            `FROM \`${assertSafeIdentifier(table)}\``;
        const rows =
            await this.prisma.$queryRawUnsafe<Array<{ newest: Date | null }>>(
                sql,
            );
        return rows[0]?.newest ?? null;
    }

    /**
     * Очистка таблиц через TRUNCATE (возвращает место на диске, в отличие
     * от DELETE). На таблицы ссылаются внешние ключи, поэтому проверка
     * ключей на время очистки снимается — в той же сессии, для этого
     * команды идут одной транзакцией (одно соединение пула). Проверка
     * возвращается в finally: иначе соединение уйдёт в пул без неё.
     */
    async truncate(tables: readonly string[]): Promise<void> {
        const safe = tables.map(assertSafeIdentifier);
        await this.prisma.$transaction(
            async tx => {
                await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0');
                try {
                    for (const table of safe) {
                        await tx.$executeRawUnsafe(
                            `TRUNCATE TABLE \`${table}\``,
                        );
                    }
                } finally {
                    await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1');
                }
            },
            { timeout: TRUNCATE_TIMEOUT_MS, maxWait: 10_000 },
        );
    }

    /** Обновить статистику MySQL, чтобы размеры в списке стали новыми. */
    async analyze(tables: readonly string[]): Promise<void> {
        const list = tables
            .map(table => `\`${assertSafeIdentifier(table)}\``)
            .join(', ');
        await this.prisma.$queryRawUnsafe(`ANALYZE TABLE ${list}`);
    }
}
