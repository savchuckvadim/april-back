/**
 * Строка ответа `tasks.task.list` (ключи camelCase, у старых ответов —
 * ВЕРХНИЕ) → строка хранилища задач. Даты Битрикса приходят со смещением —
 * в момент UTC общей утилитой `parseBitrixField` (как `reportTaskRowOf`),
 * не руками. Чистые функции.
 */
import type { KpiTaskFactRow } from '@lib/kpi-task-store';
import { parseBitrixField, type ETimeZone } from '@lib/shared/lib/date';
import { reportTaskRowsOf } from '../../report/lib/report-tasks-overdue.util';
import {
    KPI_TASK_STORE_MIN_MOMENT_MS,
    KPI_TASK_STORE_MIN_YEAR,
} from '../constants/task-store.const';

/** Наибольший статус, который помещается в колонку (UnsignedTinyInt). */
const MAX_STATUS = 255;

/** Целое положительное число из числа или строки; иначе null. */
export function positiveIntOf(raw: unknown): number | null {
    const value =
        typeof raw === 'number'
            ? raw
            : typeof raw === 'string' && raw.trim()
              ? Number(raw)
              : NaN;
    return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/**
 * Момент из даты Битрикса; пусто или «нулевая» дата (год до
 * `KPI_TASK_STORE_MIN_YEAR`) — null: 0000 год база не принимает, и одна
 * такая задача срывала перечитку всего портала.
 */
function momentOf(raw: unknown, timezone: ETimeZone): Date | null {
    const moment = parseBitrixField(raw, timezone)?.toDate() ?? null;
    return moment && moment.getUTCFullYear() >= KPI_TASK_STORE_MIN_YEAR
        ? moment
        : null;
}

/**
 * Срок задачи; не указан — null. Указан, но год невозможный («нулевая» дата,
 * опечатка 0203 вместо 2026) — самый ранний момент хранилища: Битрикс
 * считает такую задачу просроченной, база должна считать так же.
 */
function deadlineOf(raw: unknown, timezone: ETimeZone): Date | null {
    const moment = momentOf(raw, timezone);
    if (moment) return moment;
    const isFilled = typeof raw === 'string' && raw.trim() !== '';
    return isFilled ? new Date(KPI_TASK_STORE_MIN_MOMENT_MS) : null;
}

/** Настоящий статус (realStatus), иначе status — если это код статуса. */
function statusOf(row: Readonly<Record<string, unknown>>): number | null {
    for (const raw of [
        row['realStatus'],
        row['REAL_STATUS'],
        row['status'],
        row['STATUS'],
    ]) {
        const status = positiveIntOf(raw);
        if (status !== null && status <= MAX_STATUS) return status;
    }
    return null;
}

/** id задачи строки ответа; нет — 0 (курсор `>ID` такую строку не учитывает). */
export function taskIdOf(row: Readonly<Record<string, unknown>>): number {
    return positiveIntOf(row['id'] ?? row['ID']) ?? 0;
}

/**
 * Строка ответа → строка хранилища; без id или без статуса — null (такую
 * не записать). Нет группы, ответственного или даты — null в поле.
 */
export function kpiTaskFactRowOf(
    row: Readonly<Record<string, unknown>>,
    timezone: ETimeZone,
): KpiTaskFactRow | null {
    const taskId = taskIdOf(row);
    const status = statusOf(row);
    if (!taskId || status === null) return null;
    return {
        taskId,
        groupId: positiveIntOf(row['groupId'] ?? row['GROUP_ID']),
        responsibleId: positiveIntOf(
            row['responsibleId'] ?? row['RESPONSIBLE_ID'],
        ),
        status,
        createdAt: momentOf(
            row['createdDate'] ?? row['CREATED_DATE'],
            timezone,
        ),
        deadlineAt: deadlineOf(row['deadline'] ?? row['DEADLINE'], timezone),
        closedAt: momentOf(row['closedDate'] ?? row['CLOSED_DATE'], timezone),
        changedAt: momentOf(
            row['changedDate'] ?? row['CHANGED_DATE'],
            timezone,
        ),
    };
}

/** Строки ответа вызова `tasks.task.list` (`{ result: { tasks: [...] } }`). */
export function taskRowsOfResponse(body: unknown): Record<string, unknown>[] {
    const result =
        typeof body === 'object' && body !== null
            ? (body as { result?: unknown }).result
            : undefined;
    return reportTaskRowsOf(result);
}
