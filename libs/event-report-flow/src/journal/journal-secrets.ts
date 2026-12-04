/**
 * Ключи, значения которых в журнал не пишутся: токены и ключи доступа
 * портала, пароли. В DTO отчёта их нет (проверено 04.12.2026: ключи
 * доступа бэк берёт сам по домену, а авторизация фрейма идёт заголовком),
 * но часть вложенных объектов (сделки, задача) фронт присылает как есть —
 * страховка на случай, если там окажется AUTH_ID встройки.
 */
const SECRET_KEYS: ReadonlySet<string> = new Set([
    'auth',
    'auth_id',
    'authid',
    'refresh_id',
    'refreshid',
    'access_token',
    'accesstoken',
    'refresh_token',
    'refreshtoken',
    'application_token',
    'client_secret',
    'secret',
    'password',
    'api_key',
    'apikey',
    'token',
]);

const isSecretKey = (key: string): boolean =>
    SECRET_KEYS.has(key.toLowerCase());

const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip);
    if (value === null || typeof value !== 'object') return value;
    const result: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
        if (isSecretKey(key)) continue;
        result[key] = strip(nested);
    }
    return result;
};

/** Копия тела отчёта без секретов — то, что ложится в журнал. */
export const withoutSecrets = (dto: object): Record<string, unknown> =>
    strip(JSON.parse(JSON.stringify(dto)) as unknown) as Record<
        string,
        unknown
    >;
