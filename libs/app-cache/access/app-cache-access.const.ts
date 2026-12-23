/**
 * Доступ к ручкам `/app-cache/*`.
 *
 * Два вида доступа, оба проверяются всегда (от `AUTH_ENABLED`,
 * `PORTAL_SESSION_GUARD_MODE` и `APRIL_INTERNAL_GUARD_MODE` не зависят):
 * - служебный — Bearer суперпользователя (вход админки) или служебный ключ
 *   April в заголовке `x-april-internal-key`: все ручки, любые записи;
 * - сессия портала (Bearer из `POST auth/portal-session`, role=client) —
 *   только ручки с пометкой фрейма (entry, set, delete) и только личные
 *   настройки владельца сессии: пространство из {@link APP_CACHE_FRAME_APPS},
 *   домен сессии, `bxUserId` пользователя сессии, адрес без `id`.
 */

/** Метаданные ручки: её можно звать сессией портала из фрейма. */
export const APP_CACHE_FRAME_ACCESS_KEY = 'appCache:frameAccess';

/**
 * Пространства (`app_cache.app`), в которых фрейм сам хранит личные настройки
 * пользователя. Серверные кэши живут в других пространствах, сессии их не
 * видят. Новое пространство личных настроек фрейма добавляется сюда.
 */
export const APP_CACHE_FRAME_APPS: readonly string[] = ['konstructor'];

/** 401: ни токена, ни служебного ключа. */
export const APP_CACHE_NO_CREDENTIALS_MESSAGE =
    'Нужен Bearer сессии портала (POST auth/portal-session) или служебный доступ';

/** 401: токен не прошёл проверку подписи или просрочен. */
export const APP_CACHE_INVALID_TOKEN_MESSAGE =
    'Невалидный или просроченный токен — переоткройте приложение из Битрикс24';

/** 403: ручка или запрос доступны только служебному доступу. */
export const APP_CACHE_SERVICE_ONLY_MESSAGE =
    'Доступ закрыт: нужен служебный доступ (токен суперпользователя или служебный ключ)';

/** 403 сессии портала: почему запрос не похож на личную настройку владельца. */
export const APP_CACHE_FRAME_REJECTIONS = {
    noSessionOwner: 'В сессии нет домена или пользователя портала',
    byId: 'Сессии портала запись доступна только по адресу app + domain + key + bxUserId',
    foreignApp: 'Сессии портала доступны только личные настройки фрейма',
    domainMismatch: 'Домен запроса не совпадает с доменом сессии',
    userMismatch: 'bxUserId запроса не совпадает с пользователем сессии',
} as const;

export type AppCacheFrameRejection = keyof typeof APP_CACHE_FRAME_REJECTIONS;

/** Ответ 401 в Swagger. */
export const APP_CACHE_UNAUTHORIZED_DESCRIPTION =
    'Нет токена и служебного ключа, или токен невалиден/просрочен. Фрейм ' +
    'берёт Bearer через POST auth/portal-session.';

/** Ответ 403 в Swagger. */
export const APP_CACHE_FORBIDDEN_DESCRIPTION =
    'Служебные ручки (list, reset, purge-expired) и доступ по id — только ' +
    'суперпользователю или со служебным ключом x-april-internal-key. Сессии ' +
    'портала на entry/set/delete доступны только её личные настройки: ' +
    `пространство ${APP_CACHE_FRAME_APPS.join(', ')}, домен и bxUserId сессии.`;
