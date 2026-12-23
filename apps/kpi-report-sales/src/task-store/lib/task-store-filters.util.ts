/**
 * Фильтры `tasks.task.list` проходов хранилища задач (чистые функции).
 * Курсор страниц `>ID` добавляет читатель. Дата фильтра — только в
 * Z-формате (`toISOString`): так же, как `changedFrom` у `KpiTasksReader`.
 */
import type { ITaskFilter } from '@/modules/bitrix/domain/tasks/task/interface/task.interface';
import { REPORT_TASK_CLOSED_STATUSES } from '../../report/lib/report-tasks-overdue.util';

/** Полная перечитка: все задачи группы обзвона. */
export const fullReloadFilter = (groupId: number): ITaskFilter => ({
    GROUP_ID: groupId,
});

/** Перечитка открытых: задачи группы не в закрытом статусе. */
export const openReloadFilter = (groupId: number): ITaskFilter => ({
    GROUP_ID: groupId,
    '!REAL_STATUS': [...REPORT_TASK_CLOSED_STATUSES],
});

/**
 * Дочитка: всё, что изменилось после момента, БЕЗ фильтра группы — так
 * видно уход задачи из группы, если при этом меняется CHANGED_DATE.
 */
export const deltaFilter = (changedFrom: Date): ITaskFilter => ({
    '>=CHANGED_DATE': changedFrom.toISOString(),
});

/** Дочитка по номерам (до 50 на запрос), без фильтра группы. */
export const byIdsFilter = (ids: readonly number[]): ITaskFilter => ({
    ID: [...ids],
});
