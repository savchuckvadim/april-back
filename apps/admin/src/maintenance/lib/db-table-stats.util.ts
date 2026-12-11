/** Сведения о таблице из information_schema, уже в числах. */
export interface DbTableStats {
    name: string;
    engine: string | null;
    /** Оценка числа строк: InnoDB считает её примерно. */
    approxRows: number;
    dataBytes: number;
    indexBytes: number;
    /** Место, которое таблица держит, но не использует. */
    freeBytes: number;
    createdAt: Date | null;
    /** Последнее изменение по данным MySQL. Может быть пустым. */
    updatedAt: Date | null;
}

/** Строка information_schema.TABLES как её отдаёт драйвер. */
export interface RawTableStats {
    name: string;
    engine: string | null;
    approx_rows: bigint | number | null;
    data_bytes: bigint | number | null;
    index_bytes: bigint | number | null;
    free_bytes: bigint | number | null;
    created_at: Date | null;
    updated_at: Date | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function toNumber(value: bigint | number | null | undefined): number {
    if (value === null || value === undefined) return 0;
    return typeof value === 'bigint' ? Number(value) : value;
}

export function mapTableStats(row: RawTableStats): DbTableStats {
    return {
        name: row.name,
        engine: row.engine,
        approxRows: toNumber(row.approx_rows),
        dataBytes: toNumber(row.data_bytes),
        indexBytes: toNumber(row.index_bytes),
        freeBytes: toNumber(row.free_bytes),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}

export function totalBytes(table: DbTableStats): number {
    return table.dataBytes + table.indexBytes;
}

/**
 * Почему очищать нельзя, или null, если можно.
 * Пустая таблица (нет записей) — очищать можно: свежих данных в ней нет.
 */
export function cleanupBlockReason(
    newestRecordAt: Date | null,
    minIdleDays: number,
    now: Date,
): string | null {
    if (!newestRecordAt) return null;
    const idleDays = Math.floor(
        (now.getTime() - newestRecordAt.getTime()) / DAY_MS,
    );
    if (idleDays >= minIdleDays) return null;
    return (
        `Последняя запись ${idleDays} дн. назад — похоже, запись снова ` +
        `включена. Очистка разрешена, если записей нет ${minIdleDays} дн.`
    );
}
