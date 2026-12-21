import { compactText } from '../shared/text.util';

/** Валюты импорта — коды Битрикса (CURRENCY_ID). */
export const IMPORT_CURRENCIES = ['RUB', 'USD', 'EUR', 'KZT', 'BYN'] as const;
export type ImportCurrency = (typeof IMPORT_CURRENCIES)[number];

export const DEFAULT_IMPORT_CURRENCY: ImportCurrency = 'RUB';

/** Написания валют (в сжатом виде, символы — как есть). */
const CURRENCY_SPELLINGS: Readonly<Record<ImportCurrency, readonly string[]>> =
    {
        RUB: ['rub', 'rur', 'руб', 'рубль', 'рубли', 'рублей', 'р', 'рф', '₽'],
        USD: ['usd', 'долл', 'доллар', 'доллары', 'долларов', 'дол', '$'],
        EUR: ['eur', 'евро', '€'],
        KZT: ['kzt', 'тенге', 'тг', '₸'],
        BYN: ['byn', 'белрубль', 'белруб', 'бел', 'белорусскийрубль'],
    };

/**
 * Валюта из ячейки: пусто → RUB; «руб.», «₽», «RUB» → RUB и т.п.
 * Не узнали — null (вызывающий решает, что сказать человеку).
 */
export function parseCurrency(
    raw: string | null | undefined,
): ImportCurrency | null {
    const text = String(raw ?? '').trim();
    if (!text) return DEFAULT_IMPORT_CURRENCY;
    const compact = compactText(text);
    for (const currency of IMPORT_CURRENCIES) {
        const spellings = CURRENCY_SPELLINGS[currency];
        if (spellings.includes(compact) || spellings.includes(text)) {
            return currency;
        }
    }
    return null;
}

/**
 * Сумма из ячейки: «106171,8», «1 200,50 ₽», «1,200.50», «1.200.000» → число.
 * Пусто → null без ошибки; мусор → NaN (вызывающий скажет человеку).
 *
 * Если есть и точка, и запятая — десятичный тот, что правее. Один и тот же
 * знак несколько раз — разделитель тысяч. Одна запятая — десятичная
 * (русский Excel), одна точка — тоже.
 *
 * «?» ПО КРАЯМ значения — знак рубля после сохранения из Excel в CSV в
 * кодировке Windows-1251: «₽» в ней нет, и «267 435 ₽» приходит как
 * «267 435 ?» (garantservisvoronezh, 17.12.2026 — 485 компаний без суммы).
 * Внутри числа «?» остаётся мусором: «12?34» — не сумма.
 */
export function parseAmount(raw: string | null | undefined): number | null {
    const text = String(raw ?? '')
        .replace(/\s/g, '')
        .replace(/(руб\.?|р\.|₽|rub|\$|€|usd|eur)/gi, '')
        .replace(/^\?+|\?+$/g, '');
    if (!text) return null;
    if (!/^-?[\d.,]+$/.test(text)) return Number.NaN;

    const lastComma = text.lastIndexOf(',');
    const lastDot = text.lastIndexOf('.');
    let normalized: string;
    if (lastComma >= 0 && lastDot >= 0) {
        const decimal = lastComma > lastDot ? ',' : '.';
        const thousands = decimal === ',' ? '.' : ',';
        normalized = text.split(thousands).join('').replace(decimal, '.');
    } else {
        const separator = lastComma >= 0 ? ',' : lastDot >= 0 ? '.' : null;
        const count = separator ? text.split(separator).length - 1 : 0;
        normalized =
            separator && count > 1
                ? text.split(separator).join('')
                : separator
                  ? text.replace(separator, '.')
                  : text;
    }
    const value = Number(normalized);
    return Number.isFinite(value) ? value : Number.NaN;
}

/** Число с разделителями внутри значения: «1 200,50», «-267.435». */
const NUMBER_GROUP = /-?\d[\d.,]*/g;

export const AMOUNT_PARSE = {
    /** Ячейка пустая. */
    empty: "empty",
    /** Число как есть. */
    exact: "exact",
    /** Число получилось после отбрасывания лишних знаков — сказать человеку. */
    cleaned: "cleaned",
    /** В ячейке несколько чисел — какое из них сумма, не знаем. */
    ambiguous: "ambiguous",
    /** Цифр нет вовсе. */
    nonNumeric: "nonNumeric",
} as const;

export type AmountParseStatus =
    (typeof AMOUNT_PARSE)[keyof typeof AMOUNT_PARSE];

export interface AmountParseResult {
    /** Сумма; null — грузить нечего. */
    value: number | null;
    status: AmountParseStatus;
}

/**
 * Сумма из ячейки «как получится»: сначала строгий разбор
 * ({@link parseAmount}), а если он не справился — отбрасываем всё, кроме
 * одного числа, и говорим об этом замечанием.
 *
 * Зачем: клиент выгружает сумму вместе с чем угодно — знаком валюты,
 * которого нет в кодировке файла («267 435 ?» вместо «267 435 ₽»),
 * припиской «в год», «от». Терять из-за этого всю сумму хуже, чем
 * загрузить число и предупредить.
 *
 * Два числа в ячейке («54 000 / 60 000») не спасаем: выбрать за человека
 * нельзя. Так же и «12?34» — это два числа, а не одно.
 */
export function parseAmountFlexible(
    raw: string | null | undefined,
): AmountParseResult {
    const strict = parseAmount(raw);
    if (strict === null) return { value: null, status: AMOUNT_PARSE.empty };
    if (!Number.isNaN(strict)) {
        return { value: strict, status: AMOUNT_PARSE.exact };
    }

    const groups = String(raw ?? "")
        .replace(/\s/g, "")
        .match(NUMBER_GROUP);
    if (!groups?.length) {
        return { value: null, status: AMOUNT_PARSE.nonNumeric };
    }
    if (groups.length > 1) {
        return { value: null, status: AMOUNT_PARSE.ambiguous };
    }
    const value = parseAmount(groups[0]);
    return value === null || Number.isNaN(value)
        ? { value: null, status: AMOUNT_PARSE.nonNumeric }
        : { value, status: AMOUNT_PARSE.cleaned };
}

