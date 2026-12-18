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
