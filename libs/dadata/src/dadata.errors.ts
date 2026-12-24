/** Ошибки клиента DaData: по классу видно, что делать (ключ, лимит, повтор). */

/**
 * Безопасная причина сетевой ошибки: только текст и код. Исходный AxiosError
 * нельзя класть в cause: в нём config.headers с ключом (Authorization), и
 * любой logger.error(error) вывел бы его через util.inspect.
 */
export class DadataTransportCause extends Error {
    readonly code?: string;
    constructor(source: unknown) {
        super(source instanceof Error ? source.message : 'неизвестная ошибка');
        this.name = 'DadataTransportCause';
        const code: unknown =
            typeof source === 'object' && source !== null && 'code' in source
                ? source.code
                : undefined;
        if (typeof code === 'string') this.code = code;
    }
}

export class DadataError extends Error {
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = new.target.name;
    }
}

/** Ключ не задан ни в админке, ни в env. */
export class DadataKeyNotConfiguredError extends DadataError {
    constructor() {
        super(
            'Ключ DaData не настроен: задайте DADATA_API_KEY в настройках приложения (админка)',
        );
    }
}

/** Некорректный вход (ИНН, БИК…) — запрос не отправлялся. */
export class DadataValidationError extends DadataError {}

/** 401/403: ключ неверный, не активирован или исчерпан по тарифу. */
export class DadataAuthError extends DadataError {
    constructor(readonly httpStatus: number) {
        super(
            `DaData отклонила ключ (HTTP ${httpStatus}): проверьте DADATA_API_KEY и тариф`,
        );
    }
}

/** 429: превышен лимит запросов. */
export class DadataRateLimitError extends DadataError {
    /** @param retryAfterMs пауза из заголовка Retry-After, если сервер её прислал */
    constructor(readonly retryAfterMs?: number) {
        super('DaData: превышен лимит запросов (HTTP 429), повторите позже');
    }
}

/** Прочие ответы не 2xx (400, 413, 5xx…). */
export class DadataRequestError extends DadataError {
    constructor(
        readonly httpStatus: number,
        readonly retryAfterMs?: number,
    ) {
        super(
            httpStatus >= 300 && httpStatus < 400
                ? `DaData ответила перенаправлением (HTTP ${httpStatus}): за перенаправлениями не идём, ключ дальше не отправляется`
                : `DaData вернула ошибку HTTP ${httpStatus}`,
        );
    }
}

/** Сеть недоступна или вышел таймаут. */
export class DadataNetworkError extends DadataError {
    /** @param cause исходная ошибка транспорта; в cause уходит только её текст и код */
    constructor(
        readonly timeout: boolean,
        cause?: unknown,
    ) {
        super(
            timeout
                ? 'DaData не ответила за отведённое время'
                : 'DaData недоступна (сетевая ошибка)',
            {
                cause:
                    cause === undefined
                        ? undefined
                        : new DadataTransportCause(cause),
            },
        );
    }
}

/** Ответ 2xx, но не по контракту DaData (нет suggestions и т.п.). */
export class DadataBadResponseError extends DadataError {
    constructor(reason: string) {
        super(`DaData вернула ответ не по контракту: ${reason}`);
    }
}
