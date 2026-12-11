import {
    BULK_VIA,
    BulkDuplicateQuery,
    BulkDuplicateVia,
} from './bulk-duplicate.types';

/**
 * Ключ названия для точного совпадения: регистр, «ё» и лишние пробелы не
 * различаются — так же сравнивает MySQL портала (`=TITLE`) и склейка импорта.
 */
export function exactTitleKey(raw: string): string {
    return raw.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

/** Ключ значения признака: им сопоставляются ответы Битрикса и компании. */
export function bulkValueKey(via: BulkDuplicateVia, value: string): string {
    if (via === BULK_VIA.title) return exactTitleKey(value);
    if (via === BULK_VIA.email) return value.trim().toLowerCase();
    // Телефон — последние 10 цифр: «+7 928…», «8928…» и «928…» — один номер.
    if (via === BULK_VIA.phone) return value.replace(/\D/g, '').slice(-10);
    return value.trim();
}

/**
 * Написания телефона для crm.duplicate.findbycomm — обе в одной команде.
 * Битрикс ищет по тому написанию, каким номер записан в CRM (проба
 * garantservisvoronezh 11.12.2026): записанный как «8…»/«+7…» находится
 * только по «7XXXXXXXXXX», записанный десятью цифрами без кода — только по
 * десяти цифрам. Поэтому российский номер уходит парой [7+10 цифр, 10 цифр];
 * ключ раскладки ответа — по-прежнему последние 10 цифр (bulkValueKey).
 * Иностранный/нестандартный номер — как есть, одним значением.
 */
export function findByCommPhones(value: string): string[] {
    const digits = value.replace(/\D/g, '');
    const local =
        digits.length === 10
            ? digits
            : digits.length === 11 && /^[78]/.test(digits)
              ? digits.slice(1)
              : null;
    return local ? [`7${local}`, local] : [digits];
}

/** Значения всех компаний без повторов (по ключу; остаётся первое написание). */
export type BulkValues = Record<BulkDuplicateVia, string[]>;

const FIELD_BY_VIA: Record<BulkDuplicateVia, keyof BulkDuplicateQuery> = {
    inn: 'inns',
    phone: 'phones',
    email: 'emails',
    title: 'titles',
};

export function collectBulkValues(
    queries: readonly BulkDuplicateQuery[],
): BulkValues {
    const values: BulkValues = { inn: [], phone: [], email: [], title: [] };
    for (const via of Object.keys(FIELD_BY_VIA) as BulkDuplicateVia[]) {
        const seen = new Set<string>();
        for (const query of queries) {
            for (const raw of valuesOf(query, via)) {
                const key = bulkValueKey(via, raw);
                if (!key || seen.has(key)) continue;
                seen.add(key);
                values[via].push(raw.trim());
            }
        }
    }
    return values;
}

/** Значения компании по признаку. */
export function valuesOf(
    query: BulkDuplicateQuery,
    via: BulkDuplicateVia,
): readonly string[] {
    const field = FIELD_BY_VIA[via];
    const list = query[field];
    return Array.isArray(list) ? list : [];
}

export function chunked<T>(items: readonly T[], size: number): T[][] {
    const step = Math.max(1, Math.floor(size));
    const chunks: T[][] = [];
    for (let i = 0; i < items.length; i += step) {
        chunks.push(items.slice(i, i + step));
    }
    return chunks;
}
