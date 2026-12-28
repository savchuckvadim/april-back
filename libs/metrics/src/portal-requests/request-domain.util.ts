/** Части HTTP-запроса, в которых приложения передают домен портала. */
export interface PortalRequestLike {
    /** Субъект, которого положил guard; домен — из проверенного токена. */
    user?: unknown;
    body?: unknown;
    query?: unknown;
    params?: unknown;
}

/** Домен портала в запросе и можно ли ему верить без сверки. */
export interface RequestDomain {
    domain: string;
    /** Домен из подписанной сессии портала, а не из тела или адреса. */
    verified: boolean;
}

const fieldOf = (source: unknown, name: string): unknown =>
    typeof source === 'object' && source !== null
        ? (source as Record<string, unknown>)[name]
        : undefined;

const textOf = (value: unknown): string | undefined =>
    typeof value === 'string' && value !== '' ? value : undefined;

/**
 * Домен портала, к которому относится запрос: сессия портала → тело
 * (`domain`; у хуков Битрикса — `auth.domain`) → строка запроса (`domain`; у
 * фреймов Битрикса — `DOMAIN`) → путь. Домена нет — `undefined`: запрос не
 * про портал (вход в админку, проверка живости).
 */
export function requestDomainOf(
    request: PortalRequestLike,
): RequestDomain | undefined {
    const session = textOf(fieldOf(request.user, 'domain'));
    if (session) return { domain: session, verified: true };

    const { body, query, params } = request;
    const domain =
        textOf(fieldOf(body, 'domain')) ??
        textOf(fieldOf(fieldOf(body, 'auth'), 'domain')) ??
        textOf(fieldOf(query, 'domain')) ??
        textOf(fieldOf(query, 'DOMAIN')) ??
        textOf(fieldOf(params, 'domain'));
    return domain ? { domain, verified: false } : undefined;
}
