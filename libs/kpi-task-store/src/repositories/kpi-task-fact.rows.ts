/**
 * Строки kpi_task_facts: что пишется, как собирается строка для вставки и
 * обновления, отпечаток для записи по разнице и чтение для потребителей.
 * Сборка данных — только здесь (id генерируется в одном месте —
 * `toCreateRow`; ключ записи — портал + taskId). Даты пишутся как есть —
 * это моменты UTC (Prisma пишет DateTime в UTC), без localDateTimeToDb.
 */
import { randomUUID } from 'crypto';
import type { Prisma } from 'generated/prisma';
import type { KpiTaskFactRow } from '../types/kpi-task-fact.type';

/** Записываемые поля строки (без id, портала и момента загрузки). */
export interface KpiTaskFactWritten {
    taskId: bigint;
    groupId: number | null;
    responsibleId: number | null;
    status: number;
    taskCreatedAt: Date | null;
    deadlineAt: Date | null;
    closedAt: Date | null;
    changedAt: Date | null;
}

/** Что читается из строки: ключ и записываемые поля. */
export const FACT_SELECT = {
    taskId: true,
    groupId: true,
    responsibleId: true,
    status: true,
    taskCreatedAt: true,
    deadlineAt: true,
    closedAt: true,
    changedAt: true,
} as const satisfies Prisma.KpiTaskFactSelect;

export type StoredFact = Prisma.KpiTaskFactGetPayload<{
    select: typeof FACT_SELECT;
}>;

/**
 * Момент до секунды: колонки DATETIME(0) хранят секунды, а миллисекунды во
 * входе сделали бы отпечаток вечно «изменившимся».
 */
const toSeconds = (value: Date | null): Date | null =>
    value === null
        ? null
        : new Date(Math.floor(value.getTime() / 1_000) * 1_000);

/** Строка загрузки → записываемые поля. */
export function toWritten(row: KpiTaskFactRow): KpiTaskFactWritten {
    return {
        taskId: BigInt(row.taskId),
        groupId: row.groupId,
        responsibleId: row.responsibleId,
        status: row.status,
        taskCreatedAt: toSeconds(row.createdAt),
        deadlineAt: toSeconds(row.deadlineAt),
        closedAt: toSeconds(row.closedAt),
        changedAt: toSeconds(row.changedAt),
    };
}

const isoOrNull = (value: Date | null): string | null =>
    value ? value.toISOString() : null;

/**
 * Отпечаток строки: все записываемые поля в фиксированном порядке (без id
 * и syncedAt). Совпал — строка не изменилась, в базу не пишется.
 */
export function fingerprintOf(row: KpiTaskFactWritten | StoredFact): string {
    return JSON.stringify([
        row.groupId,
        row.responsibleId,
        row.status,
        isoOrNull(row.taskCreatedAt),
        isoOrNull(row.deadlineAt),
        isoOrNull(row.closedAt),
        isoOrNull(row.changedAt),
    ]);
}

/** Строка для createMany — единственное место генерации id. */
export function toCreateRow(
    portalId: bigint,
    row: KpiTaskFactWritten,
    syncedAt: Date,
): Prisma.KpiTaskFactCreateManyInput {
    return { id: randomUUID(), portalId, ...row, syncedAt };
}

/**
 * Данные обновления изменившейся строки (ключ — портал + taskId; сам
 * taskId пишется тем же значением).
 */
export function toUpdateData(
    row: KpiTaskFactWritten,
    syncedAt: Date,
): Prisma.KpiTaskFactUpdateInput {
    return { ...row, syncedAt };
}

/** Лежащая строка → строка для потребителей. */
export function toRow(row: StoredFact): KpiTaskFactRow {
    return {
        taskId: Number(row.taskId),
        groupId: row.groupId,
        responsibleId: row.responsibleId,
        status: row.status,
        createdAt: row.taskCreatedAt,
        deadlineAt: row.deadlineAt,
        closedAt: row.closedAt,
        changedAt: row.changedAt,
    };
}
