import type { IField } from '@lib/portal-lib/portal/interfaces/portal.interface';

/**
 * Значения записей списков «ОП KPI» / «ОП История» из `lists.element.get`:
 * общее для читателей, которые разбирают сырой ответ сами (записи рядом по
 * времени, история клиента для автопризнаков).
 */

/** Сырое значение свойства → первый скаляр ({id: value} у Битрикса — значение). */
export const firstListScalar = (raw: unknown): string | null => {
    if (raw == null) return null;
    if (Array.isArray(raw)) {
        for (const entry of raw) {
            const value = firstListScalar(entry);
            if (value) return value;
        }
        return null;
    }
    if (typeof raw === 'object') return firstListScalar(Object.values(raw));
    if (typeof raw === 'string' || typeof raw === 'number') {
        const text = String(raw).trim();
        return text || null;
    }
    return null;
};

/** Ключ фильтра и select свойства — bitrixCamelId (канон SalesListReaderService). */
export const listFilterKey = (field: IField): string =>
    field.bitrixCamelId || field.bitrixId;
