import type { PayValidationIssue } from './pay.types';

/** Ошибки клиента сервера оплат: по классу видно, что делать (ключ, данные счёта, повтор). */

export class AprilConnectError extends Error {
    constructor(message: string) {
        super(message);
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

/** Прочие ответы не 2xx (400, 5xx…). */
export class AprilConnectRequestError extends AprilConnectError {
    constructor(readonly httpStatus: number) {
        super(`Сервер оплат вернул ошибку HTTP ${httpStatus}`);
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
    constructor(readonly timeout: boolean) {
        super(
            timeout
                ? 'Сервер оплат не ответил за отведённое время'
                : 'Сервер оплат недоступен (сетевая ошибка)',
        );
    }
}

function describeIssues(issues: readonly PayValidationIssue[]): string {
    if (issues.length === 0) return 'причина не указана';
    return issues
        .map(issue => `${issue.loc.join('.')} — ${issue.msg}`)
        .join('; ');
}
