/** Сутки: найденная запись реестра меняется редко. */
export const REQUISITES_FOUND_TTL_SEC = 24 * 60 * 60;

/** Час: «не найдено» не должно прилипать надолго (организацию могли только зарегистрировать). */
export const REQUISITES_EMPTY_TTL_SEC = 60 * 60;

/** Версия в префиксе: смена формы записи кэша не читает старые данные. */
export const REQUISITES_CACHE_PREFIX = 'konstructor:requisites:v1';

/** Сбой настройки или сервиса пишется в лог уровнем error не чаще раза в это окно на вид сбоя. */
export const REQUISITES_ERROR_LOG_WINDOW_MS = 30 * 60 * 1000;

/**
 * Лимиты считаются по промахам кэша, то есть по настоящим походам в DaData.
 * У DaData бесплатно 10 000 запросов в сутки на ключ, сброс в полночь по
 * Москве; общий порог оставляет запас на соседние службы с тем же ключом.
 */
export const REQUISITES_LIMIT_TOTAL_PER_DAY = 9_000;

/** На один портал в сутки: один портал не съедает общий лимит остальных. */
export const REQUISITES_LIMIT_PORTAL_PER_DAY = 1_500;

/** На сотрудника в минуту: защита от скрипта и зависшей кнопки. */
export const REQUISITES_LIMIT_USER_PER_MINUTE = 30;

/** Общий счётчик выше этого значения: отказ DaData 403 объясняем лимитом. */
export const REQUISITES_TOTAL_NEAR_LIMIT = 8_500;

/** Москва без перехода на летнее время: UTC+3. */
export const MOSCOW_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Коды в теле ответа 400: фронт показывает менеджеру по ним нужную подсказку. */
export const REQUISITES_ERROR_CODES = {
    invalidInput: 'REQUISITES_INVALID_INPUT',
    disabled: 'REQUISITES_DISABLED',
    notConfigured: 'REQUISITES_NOT_CONFIGURED',
    rateLimit: 'REQUISITES_RATE_LIMIT',
    unavailable: 'REQUISITES_UNAVAILABLE',
} as const;

export type RequisitesErrorCode =
    (typeof REQUISITES_ERROR_CODES)[keyof typeof REQUISITES_ERROR_CODES];

export const REQUISITES_MESSAGES = {
    disabled:
        'Поиск реквизитов по ИНН выключен на портале: включите настройку «Реквизиты по ИНН (DaData)»',
    notConfigured: 'Сервис реквизитов не настроен, обратитесь к администратору',
    tooOften: 'Слишком часто: подождите минуту и повторите',
    portalLimit: 'Лимит портала на сегодня исчерпан, повторите завтра',
    totalLimit: 'Общий лимит сервиса на сегодня исчерпан, повторите завтра',
    burst: 'Сервис реквизитов перегружен, повторите через несколько секунд',
    keyOrLimit:
        'Сервис реквизитов недоступен: проверьте ключ или суточный лимит DaData',
    unavailable: 'Сервис реквизитов не отвечает, попробуйте позже',
    needInnOrOgrn: 'Укажите ИНН или ОГРН',
    needBic: 'Укажите БИК',
    badInn: 'ИНН должен состоять из 10 цифр (организация) или 12 цифр (ИП)',
    badInnSum: 'ИНН не прошёл проверку контрольной суммы, проверьте цифры',
    badOgrn: 'ОГРН должен состоять из 13 цифр, ОГРНИП из 15 цифр',
    badOgrnSum: 'ОГРН не прошёл проверку контрольной суммы, проверьте цифры',
    badKpp: 'КПП должен состоять из 9 знаков',
    badBic: 'БИК должен состоять из 9 цифр',
} as const;
