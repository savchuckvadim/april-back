/** Константы клиента сервера оплат СБП (april-garant.ru, «Сервер 2»). */
import {
    APRIL_CONNECT_PAY_API_KEY_KEY,
    APRIL_CONNECT_PAY_BASE_URL_DEFAULT,
    APRIL_CONNECT_PAY_BASE_URL_KEY,
} from '@lib/vendor-settings';

/** Ключи настроек вендора (админка, группа «april-connect»); env с теми же именами — запасной путь. */
export const APRIL_CONNECT_CREDENTIAL_KEYS = {
    baseUrl: APRIL_CONNECT_PAY_BASE_URL_KEY,
    apiKey: APRIL_CONNECT_PAY_API_KEY_KEY,
} as const;

/** Адрес сервера оплат, если в настройках не задан другой. */
export const APRIL_CONNECT_DEFAULT_BASE_URL =
    APRIL_CONNECT_PAY_BASE_URL_DEFAULT;

/** Пути API сервера оплат (из openapi/pay.openapi.json). */
export const APRIL_CONNECT_PAY_ENDPOINTS = {
    linksBatch: '/api/pay/links/batch',
} as const;

/** Заголовок с ключом — и в наших запросах, и во входящем вебхуке payment.succeeded. */
export const APRIL_CONNECT_API_KEY_HEADER = 'X-API-Key';

/** Сервер принимает в одном запросе от 1 до 50 счетов. */
export const APRIL_CONNECT_PAY_BATCH_MAX = 50;

export const APRIL_CONNECT_REQUEST_TIMEOUT_MS = 30_000;

/** Организация, от имени которой выставлен счёт. */
export const PAY_SITE_KEYS = ['april', 'kavkaz', 'ip'] as const;

/** Статусы платёжной ссылки. */
export const PAY_LINK_STATUSES = ['pending', 'paid'] as const;
