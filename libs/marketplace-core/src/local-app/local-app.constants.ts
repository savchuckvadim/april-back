/**
 * Подключение портала локальным приложением «April»: что клиент вводит в
 * Битрикс24 (адреса, права) и что вносит к нам (client_id/secret).
 * Единый источник для инструкции в кабинете и в админке.
 */

/** Адрес нашего API по умолчанию (HANDLER'ы приложения). */
export const LOCAL_APP_DEFAULT_API_URL = 'https://api.pbx.april-app.ru';
/** Переменная с публичным адресом API (тот же, что у установки). */
export const LOCAL_APP_API_URL_ENV = 'MARKETPLACE_API_PUBLIC_URL';

/** Пути приложения на нашем API (глобальный префикс `api`). */
export const LOCAL_APP_PATHS = {
    /** «Путь обработчика» — открытие приложения из левого меню. */
    handler: '/api/bitrix-marketplace/app',
    /** «Путь для первоначальной установки». */
    install: '/api/bitrix-marketplace/install',
} as const;

/**
 * Права (scope) локального приложения: код → название, как в списке
 * «Настройка прав» Битрикс24 (код там стоит в скобках после названия).
 *
 * Только настоящие коды из справочника Битрикс24: по этому же списку
 * сверяется готовность к OAuth, и выдуманный код не дал бы перевести ни
 * один портал. Прав на события нет — `event.*` доступны любому приложению;
 * `tasks` не нужен — всё, что в нём есть, открывает `task`.
 */
export const LOCAL_APP_SCOPE_TITLES = {
    crm: 'CRM',
    task: 'Задачи',
    user: 'Пользователи',
    user_brief: 'Пользователи (минимальный)',
    'user.userfield': 'Пользовательские поля пользователя',
    userfieldconfig: 'Настройки пользовательских полей',
    department: 'Структура компании',
    sonet_group: 'Рабочие группы',
    placement: 'Встраивание приложений',
    im: 'Чат и уведомления',
    imbot: 'Создание и управление Чат-ботами',
    telephony: 'Телефония',
    lists: 'Списки',
    disk: 'Диск',
    calendar: 'Календарь',
    bizproc: 'Бизнес-процессы',
    rpa: 'Роботизация бизнеса',
    entity: 'Хранилище данных',
} as const;

export type LocalAppScope = keyof typeof LOCAL_APP_SCOPE_TITLES;

/** Коды прав — отметить в Битрикс24 при создании приложения. */
export const LOCAL_APP_SCOPES = Object.keys(
    LOCAL_APP_SCOPE_TITLES,
) as LocalAppScope[];

/** «Задачи (task)» — так право подписано в списке Битрикс24. */
export const localAppScopeLabel = (scope: LocalAppScope): string =>
    `${LOCAL_APP_SCOPE_TITLES[scope]} (${scope})`;

/** Раздел «Разработчикам → Другое» портала, где создают локальное приложение. */
export function localAppDevSectionUrl(domain: string): string {
    return `https://${domain}/devops/section/standard/`;
}

/**
 * Код приложения Битрикса для локального приложения: `local.<id>.<число>`
 * (например `local.5f1a2b3c4d5e6.12345678`).
 */
export const LOCAL_APP_CLIENT_ID_RE = /^local\.[a-z0-9]+\.[a-z0-9]+$/i;
/** Ключ приложения: без пробелов, разумной длины. */
export const LOCAL_APP_CLIENT_SECRET_RE = /^\S{10,200}$/;

/** Итог проверки ключей пробным обновлением токена. */
export const LOCAL_APP_CHECK_RESULTS = [
    'ok',
    'no_keys',
    'not_installed',
    'keys_invalid',
    'reopen_app',
    'unavailable',
] as const;
export type LocalAppCheckResult = (typeof LOCAL_APP_CHECK_RESULTS)[number];
