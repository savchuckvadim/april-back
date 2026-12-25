import { normalizePortalDomain } from '@lib/auth/portal-session/portal-session.const';
import { UserInputException } from '@lib/core/filters/user-input.exception';

/** Стандартные порты сайта: в адресе портала ничего не значат. */
const DEFAULT_PORT = /:(?:80|443)$/;

/**
 * Домен портала из того, что вписал человек: «https://Company.bitrix24.ru/crm/»,
 * « company.bitrix24.ru » и «company.bitrix24.ru» — один и тот же портал.
 * Коробочный Битрикс24 со своим доменом допустим.
 *
 * @returns «company.bitrix24.ru» или null, если это не похоже на домен
 */
export function parsePortalDomain(raw: string): string | null {
    const host = raw
        .trim()
        .replace(/^https?:/i, '')
        .replace(/^\/+/, '')
        .split(/[/?#]/)[0]
        .replace(DEFAULT_PORT, '');
    return normalizePortalDomain(host);
}

/**
 * То же, но непохожее на домен — ошибка ввода с понятным текстом (400).
 * @throws UserInputException
 */
export function requirePortalDomain(raw: string): string {
    const domain = parsePortalDomain(raw);
    if (!domain) {
        throw new UserInputException(
            `«${raw.trim()}» не похоже на домен портала Битрикс24 — укажите адрес вида company.bitrix24.ru`,
        );
    }
    return domain;
}
