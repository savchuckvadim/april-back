/**
 * Контакты заявки поставки: чистые функции объединения и выбора недостающих.
 * Обращения к Битриксу делает InitSupplyContactsService, здесь только данные.
 */

/** Элемент привязки контакта, как его отдают crm.deal/company.contact.items.get. */
export interface ContactBindingItem {
    CONTACT_ID?: number | string | null;
    SORT?: number | string | null;
    IS_PRIMARY?: string | null;
}

/** Идентификатор Битрикса: положительное целое, всё остальное отбрасывается. */
export const toPositiveId = (value: unknown): number | null => {
    if (typeof value !== 'number' && typeof value !== 'string') {
        return null;
    }
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
};

/** Список значений → уникальные id, порядок первого появления сохраняется. */
export const uniqueContactIds = (values: readonly unknown[]): number[] => {
    const seen = new Set<number>();
    const result: number[] = [];
    for (const value of values) {
        const id = toPositiveId(value);
        if (id !== null && !seen.has(id)) {
            seen.add(id);
            result.push(id);
        }
    }
    return result;
};

/** SORT привязки числом; пусто или не число — null. */
const sortValue = (item: ContactBindingItem): number | null => {
    if (item.SORT === null || item.SORT === undefined || item.SORT === '') {
        return null;
    }
    const sort = Number(item.SORT);
    return Number.isFinite(sort) ? sort : null;
};

/** Привязка без SORT уходит после привязок с SORT. */
const compareSort = (left: number | null, right: number | null): number => {
    if (left === right) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    return left - right;
};

/**
 * Привязки контактов → id: основной контакт первым, дальше по SORT, при
 * равенстве порядок ответа Битрикса. Первый в списке станет основным
 * контактом новой сервисной сделки (CONTACT_IDS из RPA).
 */
export const orderedBindingIds = (
    items: readonly ContactBindingItem[] | null | undefined,
): number[] => {
    const rows = (items ?? []).map((item, index) => ({ item, index }));
    rows.sort((left, right) => {
        const primary =
            Number(right.item.IS_PRIMARY === 'Y') -
            Number(left.item.IS_PRIMARY === 'Y');
        if (primary !== 0) return primary;
        const bySort = compareSort(sortValue(left.item), sortValue(right.item));
        return bySort !== 0 ? bySort : left.index - right.index;
    });
    return uniqueContactIds(rows.map(row => row.item.CONTACT_ID));
};

/**
 * Полный список контактов заявки: сначала выбранные в форме (так было
 * раньше), затем контакты сделки, затем контакты компании. Без дублей.
 */
export const mergeSupplyContactIds = (sources: {
    form: readonly unknown[];
    deal: readonly number[];
    company: readonly number[];
}): number[] =>
    uniqueContactIds([...sources.form, ...sources.deal, ...sources.company]);

/** Контакты из `wanted`, которых ещё нет среди привязанных к сделке. */
export const missingContactIds = (
    wanted: readonly number[],
    bound: readonly number[],
): number[] => {
    const boundSet = new Set(bound);
    return wanted.filter(id => !boundSet.has(id));
};

/** Шаг SORT между контактами, которые мы добавляем после уже привязанных. */
export const CONTACT_SORT_STEP = 10;

/**
 * SORT для добавляемых контактов: после самого большого SORT среди уже
 * привязанных, чтобы порядок и основной контакт сделки не менялись.
 * Привязанных нет (или SORT не прочитан) — null, SORT назначит Битрикс.
 */
export const nextContactSort = (
    items: readonly ContactBindingItem[],
    position: number,
): number | null => {
    const sorts = items
        .map(sortValue)
        .filter((sort): sort is number => sort !== null);
    if (!sorts.length) {
        return null;
    }
    return Math.max(...sorts) + CONTACT_SORT_STEP * (position + 1);
};
