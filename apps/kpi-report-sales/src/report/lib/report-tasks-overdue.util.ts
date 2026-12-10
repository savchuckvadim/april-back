import { EBXTaskStatus } from '@/modules/bitrix/domain/tasks/task/interface/task.interface';
import { parseBitrixField, type ETimeZone } from '@lib/shared/lib/date';

/**
 * Просрочки по задачам группы обзвона (отчёт alfacentr, этап 4): разбор
 * строк `tasks.task.list` (ответ camelCase) и правило «просрочена».
 * Чистые функции — без Битрикса.
 */

/** Закрытые для отчёта статусы: «ждёт контроля» и «завершена». */
export const REPORT_TASK_CLOSED_STATUSES: readonly string[] = [
    EBXTaskStatus.SUPPOSEDLY_COMPLETED,
    EBXTaskStatus.COMPLETED,
];

/** Поля задачи, нужные правилу (select tasks.task.list). */
export const REPORT_TASK_SELECT = [
    'ID',
    'DEADLINE',
    'CLOSED_DATE',
    'STATUS',
    'REAL_STATUS',
];

/** Задача для правила: срок, когда закрыта, закрыта ли (моменты — мс). */
export interface ReportTaskRow {
    id: number;
    deadlineAt: number | null;
    closedAt: number | null;
    closed: boolean;
}

const textOf = (raw: unknown): string =>
    typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '';

const momentOf = (raw: unknown, timezone: ETimeZone): number | null => {
    const parsed = parseBitrixField(raw, timezone);
    return parsed ? parsed.valueOf() : null;
};

/** Строка ответа → задача; без id — null. Статус — настоящий (realStatus), иначе status. */
export function reportTaskRowOf(
    row: Readonly<Record<string, unknown>>,
    timezone: ETimeZone,
): ReportTaskRow | null {
    const id = Number(row['id'] ?? row['ID'] ?? 0);
    if (!Number.isFinite(id) || id <= 0) return null;
    const status = textOf(
        row['realStatus'] ??
            row['REAL_STATUS'] ??
            row['status'] ??
            row['STATUS'],
    );
    return {
        id,
        deadlineAt: momentOf(row['deadline'] ?? row['DEADLINE'], timezone),
        closedAt: momentOf(row['closedDate'] ?? row['CLOSED_DATE'], timezone),
        closed: REPORT_TASK_CLOSED_STATUSES.includes(status),
    };
}

/**
 * Просрочена ли задача: закрыта позже срока, либо не закрыта и срок уже
 * прошёл. Открытая задача со сроком в будущем — ещё не просрочка; без
 * срока — не просрочка; закрытая без даты закрытия — не просрочка.
 */
export function isReportTaskOverdue(task: ReportTaskRow, now: number): boolean {
    if (task.deadlineAt === null) return false;
    if (task.closed) {
        return task.closedAt !== null && task.closedAt > task.deadlineAt;
    }
    return task.deadlineAt < now;
}

/** «Просрочено сейчас»: не закрыта и срок прошёл (снимок дайджеста). */
export function isReportTaskOverdueNow(
    task: ReportTaskRow,
    now: number,
): boolean {
    return !task.closed && task.deadlineAt !== null && task.deadlineAt < now;
}

/** Строки ответа команды `tasks.task.list` (`{ tasks: [...] }`). */
export function reportTaskRowsOf(raw: unknown): Record<string, unknown>[] {
    const tasks = (raw as { tasks?: unknown } | null)?.tasks;
    return Array.isArray(tasks)
        ? tasks.filter(
              (task): task is Record<string, unknown> =>
                  typeof task === 'object' && task !== null,
          )
        : [];
}
