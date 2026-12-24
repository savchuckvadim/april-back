/** Строка сущности тестового Битрикса. */
export type FakeRow = Record<string, unknown>;

const text = (value: unknown): string =>
    typeof value === 'string' || typeof value === 'number' ? String(value) : '';

const listOf = (value: unknown): string[] =>
    (Array.isArray(value) ? value : [value]).map(text);

/**
 * Фильтр списка, как его понимает Битрикс: `=ID` и `@id` — вхождение,
 * массив — любое из значений, `!ПОЛЕ: ''` — не пусто, `!ПОЛЕ: x` — не равно.
 */
export const matchesFilter = (
    row: FakeRow,
    filter: Record<string, unknown>,
): boolean =>
    Object.entries(filter).every(([key, wanted]) => {
        const negative = key.startsWith('!');
        const field = row[key.replace(/^[!=@]/, '')];
        const values = listOf(field);
        if (negative && wanted === '') return values.some(Boolean);
        const hit = listOf(wanted).some(item => values.includes(item));
        return negative ? !hit : hit;
    });
