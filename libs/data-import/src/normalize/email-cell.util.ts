import { normalizeEmail } from '@lib/portal-lib/pbx-duplicate/lib/normalize.util';
import { cleanText, uniqueStrings } from '../shared/text.util';

export interface EmailCellResult {
    emails: string[];
    invalid: string[];
}

const EMAIL_SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Ячейка почты: несколько адресов через «,», «;» или пробел. Адрес
 * нормализуется (normalizeEmail — trim + нижний регистр) и проверяется
 * на форму «имя@домен.зона»; всё прочее — в invalid для предупреждения.
 */
export function parseEmailCell(
    raw: string | null | undefined,
): EmailCellResult {
    const emails: string[] = [];
    const invalid: string[] = [];
    const parts = cleanText(raw)
        .split(/[\s,;]+/)
        .map(part =>
            part.replace(/^mailto:/i, '').replace(/^[<(]+|[>).]+$/g, ''),
        )
        .filter(Boolean);
    for (const part of parts) {
        const email = normalizeEmail(part);
        if (email && EMAIL_SHAPE.test(email)) emails.push(email);
        else invalid.push(part);
    }
    return { emails: uniqueStrings(emails), invalid };
}
