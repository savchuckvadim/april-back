/** Ошибки клиента DaData: по классу видно, что делать (ключ, лимит, повтор). */

export class DadataError extends Error {
    constructor(message: string) {
        super(message);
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
    constructor() {
        super('DaData: превышен лимит запросов (HTTP 429), повторите позже');
    }
}

/** Прочие ответы не 2xx (400, 413, 5xx…). */
export class DadataRequestError extends DadataError {
    constructor(readonly httpStatus: number) {
        super(`DaData вернула ошибку HTTP ${httpStatus}`);
    }
}

/** Сеть недоступна или вышел таймаут. */
export class DadataNetworkError extends DadataError {
    constructor(readonly timeout: boolean) {
        super(
            timeout
                ? 'DaData не ответила за отведённое время'
                : 'DaData недоступна (сетевая ошибка)',
        );
    }
}
