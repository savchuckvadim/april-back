/**
 * Доступ к ручкам `/app-cache/*`.
 *
 * Два вида доступа, оба проверяются всегда (от `AUTH_ENABLED`,
 * `PORTAL_SESSION_GUARD_MODE` и `APRIL_INTERNAL_GUARD_MODE` не зависят):
 * - служебный — Bearer суперпользователя (вход админки) или служебный ключ
 *   April в заголовке `x-april-internal-key`: все ручки, любые записи;
 * - сессия портала (Bearer из `POST auth/portal-session`, role=client) —
 *   только ручки с пометкой фрейма (entry, set, delete) и только личные
 *   настройки владельца сессии: пространство и ключ из
 *   {@link APP_CACHE_FRAME_KEYS}, домен сессии, `bxUserId` пользователя
 *   сессии, адрес без `id`, без служебных полей записи, `data` не больше
 *   {@link APP_CACHE_FRAME_DATA_MAX_BYTES}.
 */

/** Метаданные ручки: её можно звать сессией портала из фрейма. */
export const APP_CACHE_FRAME_ACCESS_KEY = 'appCache:frameAccess';

/**
 * Личные настройки, которые фрейм хранит сам: пространство (`app_cache.app`)
 * → ключи. Серверные кэши живут в других пространствах и ключах, сессии их
 * не видят. Новый ключ (или пространство) личных настроек фрейма добавляется
 * сюда вместе с фронтом, иначе его запись получит 403.
 *
 * konstructor — хелперы `apps/konstructor/modules/.../lib/api/*-helper.ts`:
 * поставщик по умолчанию, стиль PDF-КП, вид наполнения.
 */
export const APP_CACHE_FRAME_KEYS: Readonly<Record<string, readonly string[]>> =
    {
        konstructor: ['document-provider', 'offer-pdf', 'composition-view'],
    };

/** Пространства личных настроек фрейма (ключи — {@link APP_CACHE_FRAME_KEYS}). */
export const APP_CACHE_FRAME_APPS: readonly string[] =
    Object.keys(APP_CACHE_FRAME_KEYS);

/**
 * Предел `data` от сессии портала — сериализованный JSON в байтах UTF-8.
 * Настройки фрейма — сотни байт; предел не даёт забить кэш мусором.
 */
export const APP_CACHE_FRAME_DATA_MAX_BYTES = 64 * 1024;

/**
 * Поля записи, которые задаёт только сервер (срок, группа сброса, теги и
 * метаданные инспекции). Личная настройка фрейма бессрочна и без них; от
 * сессии такое поле — отказ, а не молчаливый пропуск.
 */
export const APP_CACHE_FRAME_FORBIDDEN_FIELDS = [
    'ttlSeconds',
    'group',
    'tags',
    'meta',
] as const;

/** 401: ни токена, ни служебного ключа. */
export const APP_CACHE_NO_CREDENTIALS_MESSAGE =
    'Нужен Bearer сессии портала (POST auth/portal-session) или служебный доступ';

/** 401: токен не прошёл проверку подписи или просрочен. */
export const APP_CACHE_INVALID_TOKEN_MESSAGE =
    'Невалидный или просроченный токен — переоткройте приложение из Битрикс24';

/** 403: ручка или запрос доступны только служебному доступу. */
export const APP_CACHE_SERVICE_ONLY_MESSAGE =
    'Доступ закрыт: нужен служебный доступ (токен суперпользователя или служебный ключ)';

/**
 * Журнал (без значения секрета): подпись токенов идёт запасным секретом
 * разработки на проде — токен суперпользователя может выпустить кто угодно.
 */
export const APP_CACHE_DEV_SECRET_ERROR =
    'AUTH_JWT_SECRET не задан — служебный доступ к app-cache по токену закрыт ' +
    '(подпись идёт запасным секретом разработки; служебный ключ и сессия ' +
    'портала работают)';

/** Отказ сессии портала: почему запрос не похож на личную настройку владельца. */
export const APP_CACHE_FRAME_REJECTIONS = {
    noSessionOwner: 'В сессии нет домена или пользователя портала',
    byId: 'Сессии портала запись доступна только по адресу app + domain + key + bxUserId',
    foreignApp: 'Сессии портала доступны только личные настройки фрейма',
    foreignKey:
        'Сессии портала доступны только известные ключи личных настроек фрейма',
    domainMismatch: 'Домен запроса не совпадает с доменом сессии',
    userMismatch: 'bxUserId запроса не совпадает с пользователем сессии',
    serverFields:
        'Срок, группу, теги и метаданные записи сессия портала не задаёт',
    dataTooLarge: `Настройка больше ${APP_CACHE_FRAME_DATA_MAX_BYTES / 1024} КБ — сессии портала столько не записать`,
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
    'известные пространство и ключ фрейма, домен и bxUserId сессии, без ' +
    `${APP_CACHE_FRAME_FORBIDDEN_FIELDS.join('/')}. Настройка больше ` +
    `${APP_CACHE_FRAME_DATA_MAX_BYTES / 1024} КБ — 413.`;
