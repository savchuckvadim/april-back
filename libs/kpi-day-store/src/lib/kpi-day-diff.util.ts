/**
 * Запись дня по разнице: что вставить, что обновить, что удалить, что
 * оставить как есть. Сравнение — по отпечатку записываемых полей, ключ —
 * elementId (в пределах портала). Чистая функция.
 */

/** Строка с ключом и отпечатком. */
export interface KpiDayDiffRow<T> {
    elementId: bigint;
    fingerprint: string;
    row: T;
}

/** Лежащая строка: ключ, отпечаток и её день. */
export interface KpiDayStoredRow {
    elementId: bigint;
    fingerprint: string;
    /** Строка лежит в записываемом дне (иначе — переехала с другого дня). */
    inDay: boolean;
    /** День, в котором строка лежит сейчас (YYYY-MM-DD). */
    day: string;
}

export interface KpiDayDiffPlan<T> {
    insert: T[];
    /** Изменившиеся строки, в т. ч. переехавшие с другого дня. */
    update: T[];
    /** Строки дня, которых больше нет в прочитанном. */
    deleteElementIds: bigint[];
    unchanged: number;
}

export function planDayDiff<T>(
    read: readonly KpiDayDiffRow<T>[],
    stored: readonly KpiDayStoredRow[],
): KpiDayDiffPlan<T> {
    const storedById = new Map(stored.map(row => [row.elementId, row]));
    const readIds = new Set(read.map(row => row.elementId));
    const plan: KpiDayDiffPlan<T> = {
        insert: [],
        update: [],
        deleteElementIds: [],
        unchanged: 0,
    };
    for (const entry of read) {
        const current = storedById.get(entry.elementId);
        if (!current) plan.insert.push(entry.row);
        else if (current.fingerprint !== entry.fingerprint) {
            plan.update.push(entry.row);
        } else plan.unchanged += 1;
    }
    for (const row of stored) {
        if (row.inDay && !readIds.has(row.elementId)) {
            plan.deleteElementIds.push(row.elementId);
        }
    }
    return plan;
}
