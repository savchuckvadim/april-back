/** Что именно удаляют: таблица базы. */
export const DELETION_TARGET = {
    PORTAL: 'portals',
    CLIENT: 'clients',
} as const;
export type DeletionTarget =
    (typeof DELETION_TARGET)[keyof typeof DELETION_TARGET];

/** Строка проверки: что привязано и сколько. */
export interface DeletionItem {
    title: string;
    count: number;
    /** На самом деле больше, чем в `count`: точное число не считалось. */
    more: boolean;
    /** Что с этим сделать или о чём помнить. */
    hint: string | null;
}

/** Проверка перед удалением. */
export interface DeletionCheck {
    id: number;
    /** Домен или название — его и вводят для подтверждения. */
    title: string;
    canDelete: boolean;
    /** Мешает удалить: пусто — можно. */
    blockers: DeletionItem[];
    /** Исчезнет вместе с записью. */
    removable: DeletionItem[];
}

export interface DeletionResult {
    id: number;
    title: string;
    removed: DeletionItem[];
}

/** Учётка организации-клиента. */
export interface ClientAccount {
    id: bigint;
    name: string;
    surname: string;
    email: string | null;
    /** Есть доступ к порталу, заявка на него или привязанный Telegram. */
    inUse: boolean;
}

/** Колонка таблицы, которая указывает на портал или клиента. */
export interface LinkedColumn {
    tableName: string;
    columnName: string;
}

/** Таблица со всеми колонками, которые указывают на удаляемую запись. */
export interface LinkedTable {
    table: string;
    idColumns: string[];
    domainColumns: string[];
}

/** Сколько строк таблицы относится к удаляемой записи. */
export interface LinkedRows {
    table: string;
    count: number;
    more: boolean;
}
