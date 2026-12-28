const ENTITIES: Readonly<Record<string, string>> = {
    '&quot;': '"',
    '&#39;': "'",
    '&#039;': "'",
    '&laquo;': '«',
    '&raquo;': '»',
    '&nbsp;': ' ',
    '&lt;': '<',
    '&gt;': '>',
    '&amp;': '&',
};

/** Название одной строкой: без HTML-мнемоник и лишних пробелов. */
export const cleanTitle = (title: string): string =>
    title
        .replace(/&(?:quot|#0?39|laquo|raquo|nbsp|lt|gt|amp);/g, entity => {
            return ENTITIES[entity] ?? entity;
        })
        .replace(/\s+/g, ' ')
        .trim();

/** Текст без BB-кодов: `[B]Логин[/B]` → `Логин`. */
export const stripBbCodes = (text: string): string =>
    text.replace(/\[\/?(?:[a-z]+(?:=[^\]]*)?|\*)\]/gi, '');

/** Вид для сравнения названий: регистр, кавычки и «ё» не важны. */
export const toComparable = (text: string): string =>
    cleanTitle(text)
        .toLowerCase()
        .replace(/[«»„“”]/g, '"')
        .replace(/ё/g, 'е');
