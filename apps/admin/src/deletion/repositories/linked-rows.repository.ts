import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/core/prisma';
import {
    DELETION_TARGET,
    DeletionTarget,
    LinkedColumn,
    LinkedRows,
    LinkedTable,
} from '../deletion.types';
import { countRowsQuery, MAX_COUNTED_ROWS } from '../lib/linked-rows.sql';

/** Столько таблиц считается одним запросом. */
const TABLES_PER_QUERY = 25;

interface CountedRow {
    tableName: string;
    counted: bigint | number;
}

/**
 * Что в базе ссылается на портал или клиента. Состав таблиц читается из
 * самой базы, а не из схемы приложения: базой пользуется и старый сайт, и
 * новая таблица попадает в проверку сама. Только чтение.
 */
@Injectable()
export class LinkedRowsRepository {
    constructor(private readonly prisma: PrismaService) {}

    /** Колонки с внешним ключом на эту таблицу. */
    foreignKeyColumns(target: DeletionTarget): Promise<LinkedColumn[]> {
        return this.prisma.$queryRaw<LinkedColumn[]>`
            SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName
            FROM information_schema.KEY_COLUMN_USAGE
            WHERE TABLE_SCHEMA = DATABASE()
              AND REFERENCED_TABLE_SCHEMA = DATABASE()
              AND REFERENCED_TABLE_NAME = ${target}
              AND REFERENCED_COLUMN_NAME = 'id'`;
    }

    /**
     * Колонки «id портала» и «домен» по названию: у части таблиц внешнего
     * ключа нет, и после удаления портала их строки остались бы ничьими.
     */
    portalColumnsByName(): Promise<LinkedColumn[]> {
        return this.prisma.$queryRaw<LinkedColumn[]>`
            SELECT c.TABLE_NAME AS tableName, c.COLUMN_NAME AS columnName
            FROM information_schema.COLUMNS c
            JOIN information_schema.TABLES t
              ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
            WHERE c.TABLE_SCHEMA = DATABASE()
              AND t.TABLE_TYPE = 'BASE TABLE'
              AND c.TABLE_NAME <> ${DELETION_TARGET.PORTAL}
              AND REPLACE(LOWER(c.COLUMN_NAME), '_', '')
                  IN ('portalid', 'domain', 'portaldomain')`;
    }

    /** Сколько строк каждой таблицы относится к записи; пустые не отдаются. */
    async count(
        tables: readonly LinkedTable[],
        id: number,
        spellings: readonly string[],
    ): Promise<LinkedRows[]> {
        const found: LinkedRows[] = [];
        // По очереди: проверка редкая, а базе работать на порталы.
        for (let at = 0; at < tables.length; at += TABLES_PER_QUERY) {
            const query = countRowsQuery(
                tables.slice(at, at + TABLES_PER_QUERY),
                id,
                spellings,
            );
            if (!query) continue;
            const rows = await this.prisma.$queryRawUnsafe<CountedRow[]>(
                query.sql,
                ...query.params,
            );
            found.push(...rows.map(toLinkedRows).filter(row => row.count > 0));
        }
        return found;
    }
}

function toLinkedRows({ tableName, counted }: CountedRow): LinkedRows {
    const count = Number(counted);
    return {
        table: tableName,
        count: Math.min(count, MAX_COUNTED_ROWS),
        more: count > MAX_COUNTED_ROWS,
    };
}
