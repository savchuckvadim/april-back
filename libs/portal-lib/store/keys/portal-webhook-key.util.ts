/**
 * Вебхук портала Битрикс24 в том виде, в каком его хранит ключ `nestKey`
 * и подставляет клиент Битрикса: путь `rest/<id пользователя>/<код>`
 * (адрес запроса — `https://<домен>/<путь>/<метод>`).
 *
 * Решение владельца 14.12.2026: источник вебхука — `nestKey` в Nest,
 * от Laravel-ключа уходим.
 */
const WEBHOOK_PATH_RE = /^rest\/(\d+)\/([A-Za-z0-9]+)\/?$/;

/** Похоже ли значение на путь вебхука Битрикса (`rest/1/abc…`). */
export function isBitrixWebhookKey(
    value: string | null | undefined,
): value is string {
    return typeof value === 'string' && WEBHOOK_PATH_RE.test(value.trim());
}

const withoutSlashes = (key: string): string =>
    key.trim().replace(/^\/+/, '').replace(/\/+$/, '');

/** Один ли это вебхук: слеши по краям значения не меняют. */
export function isSameBitrixWebhook(left: string, right: string): boolean {
    return withoutSlashes(left) === withoutSlashes(right);
}

/** Итог разбора введённого вебхука. */
export type BitrixWebhookParse =
    | { ok: true; key: string }
    | { ok: false; reason: string };

/**
 * Приводит введённый вебхук к пути `rest/<id>/<код>`. Принимает полный
 * адрес из Битрикс24 («https://портал.bitrix24.ru/rest/1/abc/») или сам путь.
 * Если указан домен портала — адрес обязан вести на него.
 */
export function parseBitrixWebhook(
    input: string,
    portalDomain?: string,
): BitrixWebhookParse {
    const raw = input.trim();
    if (!raw) return { ok: false, reason: 'Вебхук пустой' };

    let path = raw;
    if (/^https?:\/\//i.test(raw)) {
        let url: URL;
        try {
            url = new URL(raw);
        } catch {
            return { ok: false, reason: 'Адрес вебхука не разобрать' };
        }
        if (
            portalDomain &&
            url.hostname.toLowerCase() !== portalDomain.toLowerCase()
        ) {
            return {
                ok: false,
                reason: `Вебхук ведёт на другой портал (${url.hostname}), а нужен ${portalDomain}`,
            };
        }
        path = url.pathname;
    }

    const match = WEBHOOK_PATH_RE.exec(path.replace(/^\/+/, ''));
    if (!match) {
        return {
            ok: false,
            reason: 'Вебхук должен быть вида https://портал.bitrix24.ru/rest/1/код/ — скопируйте адрес входящего вебхука из Битрикс24',
        };
    }
    return { ok: true, key: `rest/${match[1]}/${match[2]}` };
}

/** `rest/1/abcdef123` → `rest/1/…f123`: видно, какой вебхук, но не сам код. */
export function maskBitrixWebhook(value: string | null): string | null {
    if (!value) return null;
    const match = /^rest\/(\d+)\/(.+?)\/?$/.exec(value.trim());
    if (!match) return '…';
    return `rest/${match[1]}/…${match[2].slice(-4)}`;
}
