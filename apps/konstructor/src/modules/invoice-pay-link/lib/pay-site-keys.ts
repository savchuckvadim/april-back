import type { PaySiteKey } from '@lib/april-connect';

/**
 * Организация на сервере оплат по ИНН поставщика счёта. Источник ИНН:
 * справочник «Организации» выгрузки 1С (ai/accountant/0412):
 * «Апрель ООО» 2629006843, «Гарант-Кавказ» 1515906172, «Савчук А.В. ИП»
 * 262900156801.
 */
export const DEFAULT_PAY_SITE_KEYS: Readonly<Record<string, PaySiteKey>> =
    Object.freeze({
        '2629006843': 'april',
        '1515906172': 'kavkaz',
        '262900156801': 'ip',
    });

const SITE_KEYS: readonly string[] = ['april', 'kavkaz', 'ip'];

const isSiteKey = (value: unknown): value is PaySiteKey =>
    typeof value === 'string' && SITE_KEYS.includes(value);

/**
 * Переопределение карты из настройки портала `invoice_pay_link_site_keys`
 * (JSON `{ "<ИНН>": "april" | "kavkaz" | "ip" }`). Пусто, битый JSON и
 * записи с чужим кодом организации или ИНН не из цифр пропускаются: остаётся
 * встроенная карта.
 */
export function parseSiteKeyOverrides(
    raw: unknown,
): Record<string, PaySiteKey> {
    if (typeof raw !== 'string' || !raw.trim()) return {};
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return {};
    }
    if (
        typeof parsed !== 'object' ||
        parsed === null ||
        Array.isArray(parsed)
    ) {
        return {};
    }
    const result: Record<string, PaySiteKey> = {};
    for (const [inn, value] of Object.entries(parsed)) {
        const key = inn.trim();
        if (/^\d{10}(\d{2})?$/.test(key) && isSiteKey(value)) {
            result[key] = value;
        }
    }
    return result;
}

/** Организация сервера оплат для ИНН поставщика; нет в карте — undefined. */
export function resolveSiteKey(
    providerInn: string | null | undefined,
    overrides: Readonly<Record<string, PaySiteKey>> = {},
): PaySiteKey | undefined {
    const inn = (providerInn ?? '').trim();
    if (!inn) return undefined;
    return overrides[inn] ?? DEFAULT_PAY_SITE_KEYS[inn];
}
