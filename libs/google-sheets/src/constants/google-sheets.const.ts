/**
 * Константы транспорта Google Sheets API (@lib/google-sheets): адреса,
 * область доступа, файл ключа служебной учётной записи, сроки токена,
 * повторы и коды ошибок. Только транспорт — о KPI библиотека не знает.
 */

/** Файл ключа служебной учётной записи: `<рабочая папка>/keys/<файл>`. */
export const GOOGLE_SHEETS_KEY_DIR = 'keys';
export const GOOGLE_SHEETS_KEY_FILE = 'google-sheets.json';

/** DI-токен пути к ключу (тесты, нестандартная раскладка); нет — по умолчанию. */
export const GOOGLE_SHEETS_KEY_PATH = Symbol('GOOGLE_SHEETS_KEY_PATH');

/** Обмен JWT на токен доступа. */
export const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_JWT_BEARER_GRANT =
    'urn:ietf:params:oauth:grant-type:jwt-bearer';

/** Чтение и запись таблиц (drive.file не подходит: файл чужой). */
export const GOOGLE_SHEETS_SCOPE =
    'https://www.googleapis.com/auth/spreadsheets';

/** Корень Sheets API v4. */
export const GOOGLE_SHEETS_API_BASE =
    'https://sheets.googleapis.com/v4/spreadsheets';

/** Тип ключа служебной учётной записи в JSON. */
export const GOOGLE_SERVICE_ACCOUNT_TYPE = 'service_account';

/** Срок JWT: Google принимает не больше часа. */
export const GOOGLE_JWT_LIFETIME_SECONDS = 3600;

/** Токен считается истёкшим за 2 минуты до срока (часы, долгий запрос). */
export const GOOGLE_TOKEN_REFRESH_MARGIN_SECONDS = 120;

/** Таймаут одного HTTP-запроса чтения и идемпотентной записи значений. */
export const GOOGLE_REQUEST_TIMEOUT_MS = 60_000;

/**
 * Таймаут не идемпотентного batchUpdate (дописывание строк): дольше
 * предела обработки Google (180 с) — клиент не бросает запрос раньше
 * сервера, иначе строки могли бы дописаться после «сбоя» и задвоиться
 * повтором (ревью 21.12, transport#3).
 */
export const GOOGLE_WRITE_TIMEOUT_MS = 190_000;

/**
 * Повторы: только 429 и 5xx (у не идемпотентной записи — только 429),
 * усечённая экспоненциальная пауза 2^n с + до 1 с случайно, потолок 32 с,
 * всего 4 попытки.
 */
export const GOOGLE_RETRY = {
    maxAttempts: 4,
    baseDelayMs: 1_000,
    maxJitterMs: 1_000,
    maxDelayMs: 32_000,
} as const;

/** HTTP-статусы, после которых запрос повторяется. */
export const GOOGLE_RETRYABLE_STATUSES: readonly number[] = [
    429, 500, 502, 503, 504,
];

/** Статус «превышена квота» — повторяется и у не идемпотентной записи. */
export const GOOGLE_RATE_LIMIT_STATUS = 429;

/** Токен просрочен или неверен — один повтор с новым токеном. */
export const GOOGLE_UNAUTHENTICATED_STATUS = 401;

/** Не чаще одного запроса в секунду на таблицу (совет Google при 503). */
export const GOOGLE_SHEETS_MIN_INTERVAL_MS = 1_000;

/** Как Google понимает значения записи: RAW — как есть, без формул. */
export const GOOGLE_VALUE_INPUT_OPTION = {
    raw: 'RAW',
} as const;
export type GoogleValueInputOption =
    (typeof GOOGLE_VALUE_INPUT_OPTION)[keyof typeof GOOGLE_VALUE_INPUT_OPTION];

/** Чтение значений без форматирования: числа — числами, даты — серийниками. */
export const GOOGLE_VALUE_RENDER_OPTION = {
    unformatted: 'UNFORMATTED_VALUE',
} as const;

/**
 * Ошибки обмена токена (поле error), которые значат «ключ или учётная
 * запись»: отозван, неверный, отключён. Прочие отказы без такого тела —
 * не ключ, а маршрут (прокси, сеть), ревью 21.12, transport#1.
 */
export const GOOGLE_OAUTH_AUTH_ERRORS: readonly string[] = [
    'invalid_grant',
    'invalid_client',
    'unauthorized_client',
    'disabled_client',
    'deleted_client',
];

/** Причина 403 «Sheets API в проекте не включён» (details[].reason). */
export const GOOGLE_SERVICE_DISABLED_REASON = 'SERVICE_DISABLED';

/** Коды ошибок транспорта — по ним админка пишет русские тексты. */
export const GOOGLE_SHEETS_ERROR = {
    /** Файла ключа на сервере нет. */
    keyMissing: 'key_missing',
    /** Файл ключа не читается или в нём нет нужных полей. */
    keyInvalid: 'key_invalid',
    /** Google не выдал токен (ключ отозван, часы сервера, учётка отключена). */
    auth: 'auth',
    /** 403: файл не выдан учётной записи или выдан только на чтение. */
    forbidden: 'forbidden',
    /** 403 SERVICE_DISABLED: Sheets API не включён в проекте Google. */
    apiDisabled: 'api_disabled',
    /** 404: неверный ID таблицы или файл удалён. */
    notFound: 'not_found',
    /** 400: запрос составлен неверно (лист, диапазон, размер сетки). */
    badRequest: 'bad_request',
    /** 429 после всех попыток. */
    rateLimited: 'rate_limited',
    /** 5xx после всех попыток. */
    server: 'server',
    /** Сеть: таймаут, обрыв, прокси не ответил. */
    network: 'network',
    /** Ответ 2xx не той формы (не JSON, нет нужных полей) — прокси или сеть. */
    badResponse: 'bad_response',
} as const;
export type GoogleSheetsErrorCode =
    (typeof GOOGLE_SHEETS_ERROR)[keyof typeof GOOGLE_SHEETS_ERROR];
export const GOOGLE_SHEETS_ERROR_CODES: readonly GoogleSheetsErrorCode[] =
    Object.values(GOOGLE_SHEETS_ERROR);
