import { LinkedColumn, LinkedTable } from '../deletion.types';

/** Дальше точное число не нужно: удалять такое всё равно нельзя. */
export const MAX_COUNTED_ROWS = 1000;

/** Имя таблицы или колонки из information_schema. */
const IDENTIFIER = /^[A-Za-z0-9_$]+$/;

/** Колонка с id портала, как бы её ни назвали: portal_id, portalId. */
const isIdColumn = (column: string): boolean =>
    column.replace(/_/g, '').toLowerCase().endsWith('id');

/**
 * Колонки → таблицы. Колонка может прийти дважды (внешний ключ и совпадение
 * по названию) — в таблице она одна.
 */
export function toLinkedTables(
    columns: readonly LinkedColumn[],
): LinkedTable[] {
    const tables = new Map<string, LinkedTable>();
    for (const { tableName, columnName } of columns) {
        const table = tables.get(tableName) ?? {
            table: tableName,
            idColumns: [],
            domainColumns: [],
        };
        tables.set(tableName, table);
        const list = isIdColumn(columnName)
            ? table.idColumns
            : table.domainColumns;
        if (!list.includes(columnName)) list.push(columnName);
    }
    return [...tables.values()];
}

export interface CountQuery {
    sql: string;
    params: string[];
}

/**
 * Один запрос «сколько строк каждой таблицы относится к записи». Сравнение —
 * только точное равенство. Id передаётся строкой: в части старых таблиц
 * колонка текстовая, а числовую MySQL приводит сам.
 *
 * @returns null — считать нечего
 */
export function countRowsQuery(
    tables: readonly LinkedTable[],
    id: number,
    spellings: readonly string[],
): CountQuery | null {
    const parts: string[] = [];
    const params: string[] = [];
    for (const { table, idColumns, domainColumns } of tables) {
        const conditions: string[] = [];
        for (const column of idColumns) {
            conditions.push(`${quote(column)} = ?`);
            params.push(String(id));
        }
        if (spellings.length) {
            for (const column of domainColumns) {
                const marks = spellings.map(() => '?').join(', ');
                conditions.push(`${quote(column)} IN (${marks})`);
                params.push(...spellings);
            }
        }
        if (!conditions.length) continue;
        parts.push(
            `SELECT '${identifier(table)}' AS tableName, COUNT(*) AS counted ` +
                `FROM (SELECT 1 FROM ${quote(table)} ` +
                `WHERE ${conditions.join(' OR ')} ` +
                `LIMIT ${MAX_COUNTED_ROWS + 1}) AS found`,
        );
    }
    return parts.length ? { sql: parts.join(' UNION ALL '), params } : null;
}

function identifier(name: string): string {
    if (!IDENTIFIER.test(name)) {
        throw new Error(`Недопустимое имя в SQL: «${name}»`);
    }
    return name;
}

const quote = (name: string): string => `\`${identifier(name)}\``;
