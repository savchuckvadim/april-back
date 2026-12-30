import { normalizePortalDomain as toHostName } from '@lib/auth';
import { normalizePortalDomain as stripUrl } from '@lib/marketplace-core';

/**
 * Облачные зоны Битрикс24, где работают наши клиенты. Адрес в такой зоне
 * выдаёт сам Битрикс, поэтому ответу с него можно верить. Портал с другим
 * адресом (коробка, другая страна) заводит админ — тогда адрес уже сохранён.
 */
const BITRIX_CLOUD_HOST = /^[a-z0-9][a-z0-9-]*\.bitrix24\.(?:ru|by|kz|com)$/;

/** Домен или ссылка на портал → имя хоста; null — это не адрес. */
export function portalHost(raw: string | null | undefined): string | null {
    return raw ? toHostName(stripUrl(raw)) : null;
}

/** Портал в облаке Битрикс24 (адрес не может принадлежать постороннему). */
export function isBitrixCloudHost(host: string): boolean {
    return BITRIX_CLOUD_HOST.test(host);
}
