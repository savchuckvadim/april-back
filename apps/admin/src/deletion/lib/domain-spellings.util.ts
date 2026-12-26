import { parsePortalDomain } from '@lib/portal-lib/store/registration/portal-domain.util';

/**
 * Как домен портала мог быть записан в таблицах: голый и с протоколом.
 * Только целиком — `garant.bitrix24.ru` не должен находить
 * `april-garant.bitrix24.ru`, поэтому сравнение идёт по точному списку.
 */
export function domainSpellings(stored: string | null): string[] {
    const raw = stored?.trim() ?? '';
    if (!raw) return [];
    const host = parsePortalDomain(raw);
    if (!host) return [raw];
    const hosts = ['https://', 'http://'].flatMap(protocol => [
        `${protocol}${host}`,
        `${protocol}${host}/`,
    ]);
    return [...new Set([raw, host, ...hosts])];
}
