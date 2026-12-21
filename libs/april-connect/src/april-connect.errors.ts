import type { PayValidationIssue } from './pay.types';

/** Ошибки клиента сервера оплат: по классу видно, что делать (ключ, данные счёта, повтор). */

/**
 * Безопасная причина сетевой ошибки: только текст и код. Исходный AxiosError
 * нельзя класть в cause: в нём config.headers с ключом (X-API-Key), и любой
 * logger.error(error) вывел бы его через util.inspect.
 */
export class AprilConnectTransportCause extends Error {
    readonly code?: string;
    constructor(source: unknown) {
        super(source instanceof Error ? source.message : 'неизвестная ошибка');
        this.name = 'AprilConnectTransportCause';
        const code: unknown =
            typeof source === 'object' && source !== null && 'code' in source
                ? source.code
                : undefined;
        if (typeof code === 'string') this.code = code;
    }
}

export class AprilConnectError extends Error {
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = new.target.name;
    }
}

/** Ключ не задан ни в админке, ни в env. */
export class AprilConnectKeyNotConfiguredError extends AprilConnectError {
    constructor() {
        super(
            'Ключ сервера оплат не настроен: задайте APRIL_CONNECT_PAY_API_KEY в настройках приложения (админка)',
        );
    }
}

/** Пустой список счетов — запрос не отправлялся. */
export class AprilConnectEmptyRequestError extends AprilConnectError {
    constructor() {
        super('Нет счетов для создания платёжных ссылок');
    }
}

/** 401/403: ключ неверный или отозван. */
export class AprilConnectAuthError extends AprilConnectError {
    constructor(readonly httpStatus: number) {
        super(
            `Сервер оплат отклонил ключ (HTTP ${httpStatus}): проверьте APRIL_CONNECT_PAY_API_KEY`,
        );
    }
}

/** 422: сервер не принял данные счёта; issues — что именно и где. */
export class AprilConnectValidationError extends AprilConnectError {
    constructor(readonly issues: readonly PayValidationIssue[]) {
        super(`Сервер оплат не принял данные счёта: ${describeIssues(issues)}`);
    }
}

/** Счёт не прошёл проверку до запроса: запрос не отправлялся. */
export class AprilConnectInvalidItemError extends AprilConnectError {
    /**
     * @param index номер счёта в переданном списке (с нуля)
     * @param field поле счёта (external_id, amount…)
     * @param externalId external_id счёта, если он есть
     */
    constructor(
        readonly index: number,
        readonly field: string,
        readonly reason: string,
        readonly externalId?: string,
    ) {
        super(
            `Счёт №${index + 1}${externalId ? ` (${externalId})` : ''}, поле ${field}: ${reason}`,
        );
    }
}

/** Адрес сервера оплат небезопасный: ключ не уйдёт по открытому каналу. */
export class AprilConnectInsecureBaseUrlError extends AprilConnectError {
    constructor(reason: string) {
        super(`Адрес сервера оплат отклонён: ${reason}`);
    }
}

/** Прочие ответы не 2xx (400, 5xx…). */
export class AprilConnectRequestError extends AprilConnectError {
    /** @param detail текст detail из ответа (FastAPI HTTPException), если он был строкой */
    constructor(
        readonly httpStatus: number,
        readonly detail?: string,
        /** пауза из заголовка Retry-After, если сервер её прислал */
        readonly retryAfterMs?: number,
    ) {
        super(
            (httpStatus >= 300 && httpStatus < 400
                ? `Сервер оплат ответил перенаправлением (HTTP ${httpStatus}): за перенаправлениями не идём, ключ дальше не отправляется`
                : `Сервер оплат вернул ошибку HTTP ${httpStatus}`) +
                (detail ? `: ${detail}` : ''),
        );
    }
}

/** Ответ 2xx, но не по контракту (нет items или ссылок меньше, чем счетов). */
export class AprilConnectBadResponseError extends AprilConnectError {
    constructor(reason: string) {
        super(`Сервер оплат вернул ответ не по контракту: ${reason}`);
    }
}

/** Сеть недоступна или вышел таймаут. */
export class AprilConnectNetworkError extends AprilConnectError {
    /** @param cause исходная ошибка транспорта; в cause уходит только её текст и код */
    constructor(
        readonly timeout: boolean,
        cause?: unknown,
    ) {
        super(
            timeout
                ? 'Сервер оплат не ответил за отведённое время'
                : 'Сервер оплат недоступен (сетевая ошибка)',
            {
                cause:
                    cause === undefined
                        ? undefined
                        : new AprilConnectTransportCause(cause),
            },
        );
    }
}

function describeIssues(issues: readonly PayValidationIssue[]): string {
    if (issues.length === 0) return 'причина не указана';
    return issues
        .map(issue => {
            const where = Array.isArray(issue.loc) ? issue.loc.join('.') : '';
            return where ? `${where} — ${issue.msg}` : String(issue.msg);
        })
        .join('; ');
}
