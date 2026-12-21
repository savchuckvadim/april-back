import { OnecCatalogItem } from '../type/onec-catalog.type';

/**
 * Имя для сравнения: без регистра, кавычек, служебных символов 1С (U+F071,
 * табуляция), «;» в конце и префикса «Гарант»; цифры отделены от букв, слова
 * отсортированы. «ГАРАНТ-Бухгалтер» и «Гарант-Бухгалтер» → «бухгалтер»,
 * «1од-интернет» и «Интернет 1 ОД» → «1 интернет од». «+» значим: до
 * вырезания прочих знаков он становится словом «plus», поэтому «Классик» и
 * «Классик +» различаются, а «Гарант-Классик+» и «ГАРАНТ-Классик +» дают одно
 * имя «plus классик» (слова отсортированы).
 */
export const normalizeOnecName = (value: string | null | undefined): string =>
    (value ?? '')
        .toLowerCase()
        .replace(/\++/g, ' plus ')
        .replace(/ё/g, 'е')
        .replace(/[-\t]/g, ' ')
        .replace(/[«»"'„“”`]/g, ' ')
        .replace(/;+\s*$/, '')
        .replace(/^\s*гарант[\s-]+/, '')
        .replace(/(\d)([^\d\s])/g, '$1 $2')
        .replace(/([^\d\s])(\d)/g, '$1 $2')
        .split(/[^0-9a-zа-я]+/i)
        .filter(Boolean)
        .sort()
        .join(' ');

/**
 * Подсказка: элемент справочника, чьё нормализованное имя совпало с одним
 * из имён нашей записи. Подходит ровно один (не папка, не удалён) — он;
 * несколько или ни одного — подсказки нет, выбирает человек.
 */
export const suggestByName = (
    names: readonly (string | null | undefined)[],
    items: readonly OnecCatalogItem[],
): OnecCatalogItem | null => {
    const wanted = new Set(
        names.map(normalizeOnecName).filter(name => name.length > 0),
    );
    if (!wanted.size) {
        return null;
    }
    const matches = items.filter(
        item =>
            !item.isFolder &&
            !item.removedAt &&
            wanted.has(normalizeOnecName(item.name)),
    );
    return matches.length === 1 ? matches[0] : null;
};

/** Организация 1С по ИНН поставщика: совпадение точное. */
export const suggestByInn = (
    inn: string | null | undefined,
    items: readonly OnecCatalogItem[],
): OnecCatalogItem | null => {
    const wanted = (inn ?? '').trim();
    if (!wanted) {
        return null;
    }
    const matches = items.filter(
        item => !item.removedAt && (item.inn ?? '').trim() === wanted,
    );
    return matches.length === 1 ? matches[0] : null;
};

/**
 * Вид договора 1С по типу поставки и бюджетности клиента: «Интернет» +
 * «Общ» / «Бюд». Подсказка есть только для понятных типов; остальные
 * выбирает человек.
 */
export const suggestContractKind = (
    supplyType: string,
    budget: boolean,
    items: readonly OnecCatalogItem[],
): OnecCatalogItem | null => {
    const prefix = supplyType.toLowerCase().includes('internet')
        ? 'Интернет'
        : null;
    if (!prefix) {
        return null;
    }
    const wanted = `${prefix}${budget ? 'Бюд' : 'Общ'}`;
    return items.find(item => !item.removedAt && item.name === wanted) ?? null;
};
