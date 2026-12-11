/**
 * Общие операции над текстом ячеек. Ячейки чужих таблиц приходят с
 * неразрывными пробелами, двойными пробелами и «ё» вперемешку с «е».
 */

/**
 * trim + схлопнуть пробельные символы в один пробел. `\s` в JS включает
 * неразрывный и узкие пробелы (U+00A0, U+2007, U+202F) — их ставит Excel.
 */
export function cleanText(raw: string | null | undefined): string {
    return String(raw ?? '')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Пустая после очистки строка → null. */
export function cleanOrNull(raw: string | null | undefined): string | null {
    const value = cleanText(raw);
    return value ? value : null;
}

/** Нижний регистр + «ё» → «е». */
export function lowerYo(raw: string): string {
    return raw.toLowerCase().replace(/ё/g, 'е');
}

/**
 * Сжатый ключ для сравнения «по смыслу»: нижний регистр, «ё» → «е»,
 * только буквы и цифры. «Номер компании (секретариат)» и
 * «номер  компании секретариат» дают одну строку.
 */
export function compactText(raw: string): string {
    return lowerYo(raw).replace(/[^a-zа-я0-9]+/g, '');
}

/**
 * Ключ названия для склейки компаний без ИНН: точное совпадение без учёта
 * регистра и лишних пробелов («ООО  Ромашка » = «ооо ромашка»).
 */
export function titleKey(raw: string): string {
    return lowerYo(cleanText(raw));
}

/** «ТАСКИНА» / «таскина» → «Таскина»; части через дефис — каждая. */
export function capitalizeWord(word: string): string {
    return word
        .split('-')
        .map(part =>
            part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : part,
        )
        .join('-');
}

/** Уникальные значения с сохранением порядка. */
export function uniqueStrings(values: readonly string[]): string[] {
    return [...new Set(values)];
}
