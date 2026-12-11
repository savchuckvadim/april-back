import { toBatchSafeText } from '@lib/bitrix/consts/batch.consts';
import { ParsedPhone } from '../normalize/phone-cell.util';

/** Множественное поле связи Битрикса (PHONE/EMAIL). */
export interface BitrixMultiField {
    VALUE: string;
    VALUE_TYPE: 'WORK' | 'MOBILE';
}

/** Российский мобильный: десять цифр ключа начинаются с 9. */
const isMobileKey = (key: string): boolean => /^9\d{9}$/.test(key);

/** Телефоны → PHONE: мобильные — MOBILE, остальные — WORK. */
export function toPhoneMultiField(
    phones: readonly ParsedPhone[],
): BitrixMultiField[] {
    return phones.map(phone => ({
        VALUE: phone.value,
        VALUE_TYPE: isMobileKey(phone.key) ? 'MOBILE' : 'WORK',
    }));
}

/** Почты → EMAIL (рабочие). */
export function toEmailMultiField(
    emails: readonly string[],
): BitrixMultiField[] {
    return emails.map(email => ({ VALUE: email, VALUE_TYPE: 'WORK' }));
}

/** Ссылка на результат команды той же пачки — целым значением. */
export const batchRef = (cmd: string): string => `$result[${cmd}]`;
const isBatchRef = (value: string): boolean => value.startsWith('$result[');

/**
 * Строки полей → безопасные для batch-строки (`&`, `+`, `%`, `#`, переносы).
 * Ссылки `$result[…]` не трогаются: их подставляет Битрикс.
 */
export function batchSafeValue(value: unknown): unknown {
    if (typeof value === 'string') {
        return isBatchRef(value) ? value : toBatchSafeText(value);
    }
    if (Array.isArray(value)) return value.map(batchSafeValue);
    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value).map(([key, item]) => [
                key,
                batchSafeValue(item),
            ]),
        );
    }
    return value;
}

/**
 * Поле пустое в понятии «дописать только пустые»: нет значения, пустая
 * строка, «нет» списка (false/0), пустой массив, деньги без суммы («|RUB»).
 */
export function isEmptyBitrixValue(value: unknown): boolean {
    if (value === null || value === undefined || value === false) return true;
    if (typeof value === 'number') return value === 0;
    if (typeof value === 'string') {
        const text = value.trim();
        return !text || text === '0' || text.startsWith('|');
    }
    if (Array.isArray(value)) return value.every(isEmptyBitrixValue);
    if (typeof value === 'object') {
        const { VALUE } = value as { VALUE?: unknown };
        return VALUE !== undefined && isEmptyBitrixValue(VALUE);
    }
    return false;
}

/** Значения множественного строкового поля списком строк. */
export function stringList(value: unknown): string[] {
    const list = Array.isArray(value) ? value : [value];
    return list
        .map(item =>
            typeof item === 'string' || typeof item === 'number'
                ? String(item).trim()
                : '',
        )
        .filter(Boolean);
}
