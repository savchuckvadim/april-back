/**
 * Запись пачки задач по разнице (чистые функции): повторы задачи во входе
 * и раскладка прочитанного на «вставить / обновить / не трогать» по
 * отпечатку лежащих строк. Удалений здесь нет — удаляют только явные
 * вызовы репозитория.
 */
import type { KpiTaskFactRow } from '../types/kpi-task-fact.type';
import {
    fingerprintOf,
    type KpiTaskFactWritten,
    type StoredFact,
} from './kpi-task-fact.rows';

/** Повторы одной задачи во входе — выигрывает последний. */
export function uniqueByTask(rows: readonly KpiTaskFactRow[]): {
    unique: KpiTaskFactRow[];
    duplicates: number;
} {
    const byTask = new Map<number, KpiTaskFactRow>();
    for (const row of rows) byTask.set(row.taskId, row);
    return {
        unique: [...byTask.values()],
        duplicates: rows.length - byTask.size,
    };
}

/** Что сделать с пачкой: новые строки, изменившиеся и сколько совпало. */
export interface KpiTaskFactWritePlan {
    insert: KpiTaskFactWritten[];
    update: KpiTaskFactWritten[];
    unchanged: number;
}

/** Прочитанное против лежащего: нет строки — вставить, отпечаток другой — обновить. */
export function planFactWrite(
    read: readonly KpiTaskFactWritten[],
    stored: readonly StoredFact[],
): KpiTaskFactWritePlan {
    const storedPrints = new Map(
        stored.map(row => [row.taskId, fingerprintOf(row)]),
    );
    const plan: KpiTaskFactWritePlan = { insert: [], update: [], unchanged: 0 };
    for (const row of read) {
        const print = storedPrints.get(row.taskId);
        if (print === undefined) plan.insert.push(row);
        else if (print !== fingerprintOf(row)) plan.update.push(row);
        else plan.unchanged += 1;
    }
    return plan;
}
