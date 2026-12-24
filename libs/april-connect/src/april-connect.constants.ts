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

/** Таймаут одной попытки запроса к серверу оплат, мс. */
export const APRIL_CONNECT_REQUEST_TIMEOUT_MS = 8_000;

/**
 * Повторы: всего 3 попытки, общий бюджет ~15 с. Повтор безопасен: сервер
 * идемпотентен по external_id (openapi/pay.openapi.json, links/batch).
 */
export const APRIL_CONNECT_RETRY_POLICY = {
    maxAttempts: 3,
    backoffMs: [300, 900],
    retryAfterCapMs: 2_000,
    attemptTimeoutMs: APRIL_CONNECT_REQUEST_TIMEOUT_MS,
    budgetMs: 15_000,
    minAttemptMs: 2_000,
} as const;

/**
 * Служебные пути проверки здоровья. Авторизация тем же X-API-Key.
 * health — быстрая (без БД и ЮKassa), ready — глубокая: настройки магазина,
 * БД и ЮKassa для домена; 503 с тем же телом, если упала любая проверка.
 */
export const APRIL_CONNECT_HEALTH_ENDPOINTS = {
    health: '/api/health',
    ready: '/api/ready',
} as const;

/**
 * Повторы проверки /api/health: попытка до 5 с, всего до ~12 с. Запрос
 * только читает, повтор безопасен.
 */
export const APRIL_CONNECT_HEALTH_RETRY_POLICY = {
    maxAttempts: 3,
    backoffMs: [300, 900],
    retryAfterCapMs: 2_000,
    attemptTimeoutMs: 5_000,
    budgetMs: 12_000,
    minAttemptMs: 1_000,
} as const;

/**
 * Повторы проверки /api/ready: попытка до 10 с (внутри сервер ждёт свои
 * проверки 2–3 с), всего до ~22 с. 503 — законный ответ, его не повторяем.
 */
export const APRIL_CONNECT_READY_RETRY_POLICY = {
    maxAttempts: 3,
    backoffMs: [300, 900],
    retryAfterCapMs: 2_000,
    attemptTimeoutMs: 10_000,
    budgetMs: 22_000,
    minAttemptMs: 2_000,
} as const;

/** Организация, от имени которой выставлен счёт. */
export const PAY_SITE_KEYS = ['april', 'kavkaz', 'ip'] as const;

/** Статусы платёжной ссылки. */
export const PAY_LINK_STATUSES = ['pending', 'paid'] as const;
