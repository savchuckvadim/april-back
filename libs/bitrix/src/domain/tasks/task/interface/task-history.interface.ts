/**
 * История изменений задачи — `tasks.task.history.list`.
 *
 * Параметры и поля ответа — строго по официальной документации (MCP
 * b24-dev-mcp, 12.12.2026): на вход `taskId`, `filter` (`{ FIELD: 'EVENT' }`),
 * `order` (`{ createdDate: 'asc' }`, по умолчанию — по убыванию времени
 * создания); ответ — `{ list: [...] }`. `start` в списке параметров
 * документации нет, но он есть в её примере вызова — нужен для дочитки,
 * если Битрикс вернул `next`.
 *
 * Формат значений снят с живого ответа (задача 829633 garantservisvoronezh):
 * у DEADLINE `from`/`to` — unix-секунды строкой (пусто/null — срок снят), у
 * STATUS — коды статуса (`'2'` → `'5'`); у NEW значения пустые.
 */

/** Поля событий истории, которые читает наш код (`field`). */
export const BX_TASK_HISTORY_FIELD = {
    /** Создание задачи (срока в событии нет). */
    NEW: 'NEW',
    /** Срок: unix-секунды строкой. */
    DEADLINE: 'DEADLINE',
    /** Статус: код EBXTaskStatus строкой. */
    STATUS: 'STATUS',
    /** Комментарий. */
    COMMENT: 'COMMENT',
    /** Привязки к CRM. */
    UF_CRM_TASK: 'UF_CRM_TASK',
} as const;
export type BxTaskHistoryField =
    (typeof BX_TASK_HISTORY_FIELD)[keyof typeof BX_TASK_HISTORY_FIELD];

export type BxTaskHistorySortDirection = 'asc' | 'desc' | 'ASC' | 'DESC';

/** Параметры `tasks.task.history.list` (только поля REST-метода). */
export interface IBXTaskHistoryListRequest {
    taskId: number | string;
    /** Фильтр по типу события: `{ FIELD: 'DEADLINE' }`. */
    filter?: { FIELD?: BxTaskHistoryField };
    /** Сортировка; по умолчанию — по убыванию времени создания события. */
    order?: {
        id?: BxTaskHistorySortDirection;
        createdDate?: BxTaskHistorySortDirection;
    };
    /** Смещение страницы — значение `next` прошлого ответа. */
    start?: number;
}

/** Изменение поля: было → стало (строка, число или null). */
export interface IBXTaskHistoryValue {
    from: string | number | null;
    to: string | number | null;
}

/** Автор события. */
export interface IBXTaskHistoryUser {
    id: number | string;
    name?: string;
    lastName?: string;
    secondName?: string;
    login?: string;
}

/** Событие истории задачи. */
export interface IBXTaskHistoryEntry {
    id?: number | string;
    /** Момент события, ISO со смещением: `2026-12-04T12:51:03+03:00`. */
    createdDate: string;
    /** Что изменилось (`BX_TASK_HISTORY_FIELD` и другие поля задачи). */
    field: string;
    value: IBXTaskHistoryValue;
    user?: IBXTaskHistoryUser;
}

/** Ответ `tasks.task.history.list`: `result.list`. */
export interface IBXTaskHistoryListResponse {
    list: IBXTaskHistoryEntry[];
}
