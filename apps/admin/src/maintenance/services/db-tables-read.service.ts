import { Injectable } from '@nestjs/common';
import { DbTablesRepository } from '../repositories/db-tables.repository';
import {
    DB_CLEANUP_TARGETS,
    DbCleanupTargetEnum,
} from '../lib/db-cleanup-targets';
import {
    cleanupBlockReason,
    DbTableStats,
    totalBytes,
} from '../lib/db-table-stats.util';
import {
    DbCleanupTargetDto,
    DbTableDto,
    DbTablesOverviewDto,
} from '../dto/db-tables.dto';

const iso = (date: Date | null): string | null =>
    date ? date.toISOString() : null;

/** Таблица → ключ очистки, в который она входит. */
const TARGET_BY_TABLE: ReadonlyMap<string, DbCleanupTargetEnum> = new Map(
    Object.values(DbCleanupTargetEnum).flatMap(target =>
        DB_CLEANUP_TARGETS[target].tables.map(
            table => [table, target] as const,
        ),
    ),
);

/** Обзор раздела «База данных»: размеры таблиц и что можно очистить. */
@Injectable()
export class DbTablesReadService {
    constructor(private readonly repository: DbTablesRepository) {}

    async overview(now: Date = new Date()): Promise<DbTablesOverviewDto> {
        const stats = await this.repository.listTables();
        const tables = stats.map(toTableDto);
        const cleanupTargets = await Promise.all(
            Object.values(DbCleanupTargetEnum).map(target =>
                this.describeTarget(target, stats, now),
            ),
        );
        return {
            totalBytes: tables.reduce((sum, t) => sum + t.totalBytes, 0),
            tables,
            cleanupTargets,
        };
    }

    /** Сведения об одном наборе очистки — на свежих данных базы. */
    async describe(
        target: DbCleanupTargetEnum,
        now: Date = new Date(),
    ): Promise<DbCleanupTargetDto> {
        const stats = await this.repository.listTables();
        return this.describeTarget(target, stats, now);
    }

    private async describeTarget(
        target: DbCleanupTargetEnum,
        stats: readonly DbTableStats[],
        now: Date,
    ): Promise<DbCleanupTargetDto> {
        const config = DB_CLEANUP_TARGETS[target];
        const own = stats.filter(t => config.tables.includes(t.name));
        const exists = own.some(t => t.name === config.freshness.table);
        const newest = exists
            ? await this.repository.newestRecordAt(
                  config.freshness.table,
                  config.freshness.column,
              )
            : null;
        return {
            target,
            label: config.label,
            description: config.description,
            tables: [...config.tables],
            totalBytes: own.reduce((sum, t) => sum + totalBytes(t), 0),
            approxRows: own.reduce((sum, t) => sum + t.approxRows, 0),
            newestRecordAt: iso(newest),
            blockReason: exists
                ? cleanupBlockReason(newest, config.minIdleDays, now)
                : 'Таблиц набора нет в базе.',
        };
    }
}

function toTableDto(table: DbTableStats): DbTableDto {
    return {
        name: table.name,
        engine: table.engine,
        approxRows: table.approxRows,
        dataBytes: table.dataBytes,
        indexBytes: table.indexBytes,
        totalBytes: totalBytes(table),
        freeBytes: table.freeBytes,
        createdAt: iso(table.createdAt),
        updatedAt: iso(table.updatedAt),
        cleanupTarget: TARGET_BY_TABLE.get(table.name) ?? null,
    };
}
