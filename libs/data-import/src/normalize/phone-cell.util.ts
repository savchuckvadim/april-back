import { normalizePhone } from '@lib/portal-lib/pbx-duplicate/lib/normalize.util';
import { cleanText } from '../shared/text.util';

/** Номер из ячейки: для записи (+7…) и ключ сравнения (10 последних цифр). */
export interface ParsedPhone {
    value: string;
    key: string;
}

/** Итог разбора ячейки телефона. */
export interface PhoneCellResult {
    phones: ParsedPhone[];
    /** Приписки к номерам («+7 928 213-22-88: доп. личный») — в комментарий. */
    notes: string[];
    /** Куски, в которых номера не нашлось или он слишком короткий. */
    invalid: string[];
}

/** Похоже на номер: цифры со скобками, пробелами и дефисами, от 7 знаков. */
const PHONE_LIKE = /\+?\d[\d\s\-().]{5,}\d/g;
/** Разделители номеров в одной ячейке. */
const PART_SEPARATOR = /[,;\n]|\s\/\s|\s+или\s+/i;

/**
 * Разбор ячейки телефона: несколько номеров через «,» «;» «/», приписки
 * к номеру («+7 928 213-22-88 , доп. личный» → номер + заметка).
 *
 * Номер записываем как +7XXXXXXXXXX для российских (10 цифр, или 11
 * с 7/8 впереди), иначе +<цифры>. Ключ — normalizePhone (последние 10
 * цифр), как у поиска дублей. Приписка без номера в своём куске цепляется
 * к предыдущему номеру: в примере клиента «доп. личный» стоит после запятой.
 */
export function parsePhoneCell(
    raw: string | null | undefined,
): PhoneCellResult {
    const result: PhoneCellResult = { phones: [], notes: [], invalid: [] };
    const parts = cleanText(raw)
        .split(PART_SEPARATOR)
        .map(part => cleanText(part))
        .filter(Boolean);

    let lastPhone: ParsedPhone | null = null;
    for (const part of parts) {
        const matches = [...part.matchAll(PHONE_LIKE)].map(m => m[0]);
        const note = cleanNote(
            matches.reduce((text, m) => text.replace(m, ' '), part),
        );

        const parsed = matches.flatMap(splitGluedNumbers).map(toParsedPhone);
        const valid = parsed.filter((p): p is ParsedPhone => p !== null);
        if (parsed.length !== valid.length) result.invalid.push(part);

        for (const phone of valid) {
            if (!result.phones.some(p => p.key === phone.key)) {
                result.phones.push(phone);
            }
        }
        const anchor = valid[valid.length - 1] ?? lastPhone;
        if (note) {
            if (anchor) result.notes.push(`${anchor.value}: ${note}`);
            else if (!matches.length) result.invalid.push(part);
        }
        if (valid.length) lastPhone = valid[valid.length - 1];
    }
    return result;
}

/** Остаток куска без номера → заметка без висящих знаков препинания. */
function cleanNote(text: string): string {
    return cleanText(text.replace(/^[\s,.;:\-–]+|[\s,;:\-–]+$/g, ''));
}

/**
 * «8 928 111 22 33 8 928 444 55 66» регэксп видит одним куском — если
 * цифр ровно на несколько российских номеров, режем по 11.
 */
function splitGluedNumbers(chunk: string): string[] {
    const digits = chunk.replace(/\D/g, '');
    if (digits.length <= 12 || digits.length % 11 !== 0) return [chunk];
    const pieces = digits.match(/\d{11}/g) ?? [];
    return pieces.every(piece => /^[78]/.test(piece)) ? pieces : [chunk];
}

function toParsedPhone(chunk: string): ParsedPhone | null {
    const key = normalizePhone(chunk);
    if (!key) return null;
    const digits = chunk.replace(/\D/g, '');
    const isRussian =
        digits.length === 10 || (digits.length === 11 && /^[78]/.test(digits));
    if (digits.length > 15) return null;
    return { value: isRussian ? `+7${key}` : `+${digits}`, key };
}

/** Мобильный российский: ключ начинается с 9. Только такие склеивают людей. */
export function isMobileKey(key: string): boolean {
    return key.length === 10 && key.startsWith('9');
}

/** Номера без повторов по ключу; остаётся первое написание. */
export function uniquePhones(phones: readonly ParsedPhone[]): ParsedPhone[] {
    const seen = new Set<string>();
    return phones.filter(phone => {
        if (seen.has(phone.key)) return false;
        seen.add(phone.key);
        return true;
    });
}
