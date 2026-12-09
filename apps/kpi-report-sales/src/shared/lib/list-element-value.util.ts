/**
 * Значения свойств элемента `lists.element.get`: Битрикс отдаёт их объектами
 * `{ valueId: value }` либо массивами — скаляры вынимаются как в
 * SalesListReaderService. Общее для дайджеста и «К исполнению» KPI-отчёта.
 */

/** Сырое значение свойства → скаляры ({id: value}-объекты и массивы — в значения). */
export function scalarsOf(raw: unknown): string[] {
    if (raw == null) return [];
    if (Array.isArray(raw)) return raw.flatMap(entry => scalarsOf(entry));
    if (typeof raw === 'object') return scalarsOf(Object.values(raw));
    if (
        typeof raw !== 'string' &&
        typeof raw !== 'number' &&
        typeof raw !== 'boolean'
    ) {
        return [];
    }
    const text = String(raw).trim();
    return text ? [text] : [];
}

export const firstScalar = (raw: unknown): string | null =>
    scalarsOf(raw)[0] ?? null;

/** Поле списка в ответе и фильтре: ключ фильтра и ключи, под которыми лежит значение. */
export interface ListElementField {
    /** Ключ фильтра и select — PROPERTY_N. */
    filterKey: string;
    /** Ключи, под которыми значение может лежать в ответе (camel и сырой id). */
    valueKeys: readonly string[];
}

/** Значение свойства из элемента по любому из известных ключей поля. */
export function listElementValue(
    row: Readonly<Record<string, unknown>>,
    field: ListElementField | undefined,
): unknown {
    if (!field) return undefined;
    for (const key of field.valueKeys) {
        if (row[key] !== undefined) return row[key];
    }
    return undefined;
}
