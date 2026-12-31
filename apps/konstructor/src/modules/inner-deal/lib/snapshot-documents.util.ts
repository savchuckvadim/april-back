export type SnapshotRecord = Record<string, unknown>;

export const asSnapshotRecord = (value: unknown): SnapshotRecord =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as SnapshotRecord)
        : {};

/**
 * Блок `documents` слепка конструктора: то, чему нет места ни в сборке, ни на
 * портале. Слепка нет, он старый или битый — пусто.
 */
export const readSnapshotDocuments = (
    rows: string | null | undefined,
): SnapshotRecord => {
    if (!rows) return {};
    try {
        return asSnapshotRecord(asSnapshotRecord(JSON.parse(rows)).documents);
    } catch {
        return {};
    }
};
