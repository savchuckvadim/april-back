/** Тире и минусы, которыми пишут дефис номера: ‐ ‑ ‒ – — ― −. */
const DASHES = /[\u2010-\u2015\u2212]/g;

/** Пробелы вокруг дефиса: «Г1 - 15» → «Г1-15». */
const SPACED_DASH = /\s*-\s*/g;

/** Кириллические буквы, похожие на латинские, сравниваются как латинские. */
const LOOKALIKES: Readonly<Record<string, string>> = {
    А: 'A',
    В: 'B',
    Е: 'E',
    К: 'K',
    М: 'M',
    Н: 'H',
    О: 'O',
    Р: 'P',
    С: 'C',
    Т: 'T',
    Х: 'X',
};

const LOOKALIKE_LETTERS = /[АВЕКМНОРСТХ]/g;

/**
 * Номер счёта в виде для сравнения: без учёта регистра, вида тире и
 * пробелов вокруг дефиса, похожие буквы кириллицы и латиницы (А/A, В/B,
 * Е/E, К/K, М/M, Н/H, О/O, Р/P, С/C, Т/T, Х/X) считаются одной буквой.
 * «г1 – 15» и «Г1-15» — один номер, «СТ-15» кириллицей и «CT-15» латиницей
 * тоже. Цифры не меняются.
 *
 * Одна функция для обеих сторон: номера из оплаты 1С и номера журнала.
 * Префикс номера (из нумератора админки) может быть любым: правила общие.
 */
export const normalizeInvoiceNumber = (
    value: string | null | undefined,
): string =>
    (value ?? '')
        .replace(DASHES, '-')
        .replace(SPACED_DASH, '-')
        .trim()
        .toUpperCase()
        .replace(LOOKALIKE_LETTERS, letter => LOOKALIKES[letter] ?? letter);

/**
 * Самая длинная группа цифр номера (первая из равных); нет цифр — пустая
 * строка. Нормализация цифр не трогает, поэтому у совпадающих номеров
 * группы одни и те же: по ней журнал отбирает кандидатов одним запросом.
 */
export const longestDigitGroup = (value: string): string => {
    // Тип задан явно: у пустого массива из «?? []» тип never[], и reduce
    // по объединению массивов теряет тип строки (TS2339)
    const groups: readonly string[] = value.match(/\d+/g) ?? [];
    return groups.reduce(
        (longest, group) => (group.length > longest.length ? group : longest),
        '',
    );
};
