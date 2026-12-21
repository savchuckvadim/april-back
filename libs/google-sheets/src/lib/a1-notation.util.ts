/**
 * A1-нотация Google Таблиц: имя листа всегда в одинарных кавычках
 * (кириллица, пробелы, двоеточие), апостроф внутри удваивается
 * (`'Jon''s'!A1`), буквы колонок с нуля (0 → A, 26 → AA). Чистые функции.
 */

const LETTERS = 26;
const CODE_A = 'A'.charCodeAt(0);

/** Имя листа для A1: `'имя'` с удвоенными апострофами. */
export function quoteSheetName(title: string): string {
    return `'${title.replace(/'/g, "''")}'`;
}

/** Буквы колонки по индексу с нуля: 0 → A, 25 → Z, 26 → AA, 701 → ZZ. */
export function columnLetter(index: number): string {
    if (!Number.isInteger(index) || index < 0) {
        throw new RangeError(`Неверный индекс колонки: ${index}`);
    }
    let rest = index + 1;
    let letters = '';
    while (rest > 0) {
        const remainder = (rest - 1) % LETTERS;
        letters = String.fromCharCode(CODE_A + remainder) + letters;
        rest = Math.floor((rest - 1) / LETTERS);
    }
    return letters;
}

/** Строки листа целиком, номера с 1: `'Лист'!1:2`. */
export function a1Rows(title: string, fromRow: number, toRow: number): string {
    return `${quoteSheetName(title)}!${fromRow}:${toRow}`;
}

/** Колонка с указанной строки до конца: `'Лист'!A3:A`. */
export function a1ColumnFrom(
    title: string,
    columnIndex: number,
    fromRow: number,
): string {
    const letter = columnLetter(columnIndex);
    return `${quoteSheetName(title)}!${letter}${fromRow}:${letter}`;
}

/** Колонки с указанной строки до конца: `'Лист'!A3:C`. */
export function a1ColumnsFrom(
    title: string,
    fromColumn: number,
    toColumn: number,
    fromRow: number,
): string {
    return (
        `${quoteSheetName(title)}!` +
        `${columnLetter(fromColumn)}${fromRow}:${columnLetter(toColumn)}`
    );
}

/** Прямоугольник: `'Лист'!AG3:AN40` (колонки с нуля, строки с 1). */
export function a1Block(
    title: string,
    fromColumn: number,
    fromRow: number,
    toColumn: number,
    toRow: number,
): string {
    return (
        `${quoteSheetName(title)}!` +
        `${columnLetter(fromColumn)}${fromRow}:${columnLetter(toColumn)}${toRow}`
    );
}

/** Отрезок одной строки: `'Лист'!A5:K5` (колонки с нуля, строка с 1). */
export function a1RowSpan(
    title: string,
    row: number,
    fromColumn: number,
    toColumn: number,
): string {
    return (
        `${quoteSheetName(title)}!` +
        `${columnLetter(fromColumn)}${row}:${columnLetter(toColumn)}${row}`
    );
}
