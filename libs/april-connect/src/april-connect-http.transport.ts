import { HttpService } from '@nestjs/axios';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
    type AxiosRequestConfig,
    type AxiosResponse,
    isAxiosError,
} from 'axios';
import { firstValueFrom } from 'rxjs';
import {
    APRIL_CONNECT_API_KEY_HEADER,
    APRIL_CONNECT_RETRY_POLICY,
} from './april-connect.constants';
import {
    AprilConnectAuthError,
    AprilConnectNetworkError,
    AprilConnectRequestError,
    type AprilConnectTransportCause,
    AprilConnectValidationError,
} from './april-connect.errors';
import {
    APRIL_CONNECT_RETRY_RUNTIME,
    DEFAULT_RETRY_RUNTIME,
    parseRetryAfterMs,
    type RetryDecision,
    type RetryPolicy,
    type RetryRuntime,
    runWithRetry,
} from './april-connect-retry';
import { secretRedactor, type SecretRedactor } from './april-connect-redact';
import {
    type AprilConnectCredentials,
    AprilConnectSettingsService,
} from './april-connect-settings.service';
import type { PayValidationIssue } from './pay.types';

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_UNPROCESSABLE = 422;
const HTTP_TOO_MANY = 429;
const HTTP_SERVER_ERROR = 500;
const TIMEOUT_CODES = ['ECONNABORTED', 'ETIMEDOUT', 'ERR_CANCELED'];
/** Сетевые сбои, при которых повтор не поможет: сломан сам запрос или адрес. */
const NO_RETRY_CODES = [
    'ERR_FR_TOO_MANY_REDIRECTS',
    'ERR_BAD_OPTION',
    'ERR_BAD_OPTION_VALUE',
    'ERR_INVALID_URL',
    'ERR_BAD_REQUEST',
    'ERR_NOT_SUPPORT',
];

/** Ответ сервера как есть: статус и тело (форму проверяет вызывающий). */
export interface AprilConnectRawResponse {
    status: number;
    data: unknown;
}

export interface AprilConnectGetOptions {
    /** Повторы и таймауты этого запроса. */
    policy: RetryPolicy;
    /** Адрес и ключ, уже прочитанные вызывающим; не заданы — из настроек. */
    credentials?: AprilConnectCredentials;
    /**
     * Статусы кроме 2xx, которые считаются законным ответом: тело отдаётся
     * вызывающему, повтора нет (503 у /api/ready).
     */
    acceptStatuses?: readonly number[];
}

/**
 * Единственное место, где мы ходим в сеть: запросы к серверу оплат с ключом и
 * разбором статусов. Сервер идемпотентен по external_id (повтор отдаёт ту же
 * ссылку), поэтому сетевой сбой, таймаут, 5xx и 429 повторяются (до 3 попыток
 * в общем бюджете времени); 400/401/403/404/422 и неверная форма ответа нет.
 * GET служебных проверок только читает, повторять его тоже безопасно.
 */
@Injectable()
export class AprilConnectHttpTransport {
    private readonly logger = new Logger(AprilConnectHttpTransport.name);

    constructor(
        private readonly http: HttpService,
        private readonly settings: AprilConnectSettingsService,
        @Optional()
        @Inject(APRIL_CONNECT_RETRY_RUNTIME)
        private readonly runtime: RetryRuntime = DEFAULT_RETRY_RUNTIME,
    ) {}

    /**
     * @returns тело ответа 2xx как есть (форму проверяет вызывающий);
     *   ошибки — классы из april-connect.errors.ts
     */
    async post(path: string, body: object): Promise<unknown> {
        const { baseUrl, apiKey } = await this.settings.getCredentials();
        return runWithRetry({
            policy: APRIL_CONNECT_RETRY_POLICY,
            runtime: this.runtime,
            run: async timeoutMs => {
                const response = await this.send(
                    { method: 'POST', url: `${baseUrl}${path}`, body },
                    apiKey,
                    timeoutMs,
                );
                assertOk(response, secretRedactor(apiKey));
                return response.data;
            },
            classify: classifyFailure,
            onRetry: (attempt, reason) =>
                this.logRetry(
                    path,
                    attempt,
                    APRIL_CONNECT_RETRY_POLICY,
                    reason,
                ),
        });
    }

    /**
     * GET служебного пути (проверки здоровья) с повторами по `options.policy`.
     * @returns статус и тело ответа 2xx или статуса из `acceptStatuses`;
     *   ошибки — классы из april-connect.errors.ts
     */
    async get(
        path: string,
        options: AprilConnectGetOptions,
    ): Promise<AprilConnectRawResponse> {
        const { baseUrl, apiKey } =
            options.credentials ?? (await this.settings.getCredentials());
        const accept = options.acceptStatuses ?? [];
        return runWithRetry({
            policy: options.policy,
            runtime: this.runtime,
            run: async timeoutMs => {
                const response = await this.send(
                    { method: 'GET', url: `${baseUrl}${path}` },
                    apiKey,
                    timeoutMs,
                );
                if (!accept.includes(response.status)) {
                    assertOk(response, secretRedactor(apiKey));
                }
                return { status: response.status, data: response.data };
            },
            classify: classifyFailure,
            onRetry: (attempt, reason) =>
                this.logRetry(path, attempt, options.policy, reason),
        });
    }

    private logRetry(
        path: string,
        attempt: number,
        policy: RetryPolicy,
        reason: string,
    ): void {
        this.logger.warn(
            `april-connect ${path}: повтор, попытка ${attempt} из ${policy.maxAttempts}, причина: ${reason}`,
        );
    }

    private async send(
        request: { method: 'GET' | 'POST'; url: string; body?: object },
        apiKey: string,
        timeoutMs: number,
    ): Promise<AxiosResponse<unknown>> {
        const config: AxiosRequestConfig = {
            timeout: timeoutMs,
            validateStatus: () => true,
            // за редиректами не идём: ключ и тело не должны уйти на другой адрес
            maxRedirects: 0,
            headers: {
                ...(request.method === 'POST'
                    ? { 'Content-Type': 'application/json' }
                    : {}),
                Accept: 'application/json',
                [APRIL_CONNECT_API_KEY_HEADER]: apiKey,
            },
        };
        try {
            return await firstValueFrom(
                request.method === 'POST'
                    ? this.http.post<unknown>(request.url, request.body, config)
                    : this.http.get<unknown>(request.url, config),
            );
        } catch (error) {
            throw new AprilConnectNetworkError(isTimeout(error), error);
        }
    }
}

/**
 * Не 2xx — ошибка нужного класса. Тексты сервера (detail, msg) идут в
 * сообщение ошибки, поэтому ключ из них вычищается до обреза (redact).
 */
function assertOk(
    response: AxiosResponse<unknown>,
    redact: SecretRedactor,
): void {
    const { status } = response;
    if (status >= 200 && status < 300) return;
    if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) {
        throw new AprilConnectAuthError(status);
    }
    if (status === HTTP_UNPROCESSABLE) {
        throw new AprilConnectValidationError(
            validationIssues(response.data).map(issue => ({
                ...issue,
                loc: issue.loc.map(part =>
                    typeof part === 'string' ? redact(part) : part,
                ),
                msg: redact(issue.msg),
            })),
        );
    }
    throw new AprilConnectRequestError(
        status,
        stringDetail(response.data, redact),
        parseRetryAfterMs(readHeader(response.headers, 'retry-after')),
    );
}

/** Повтор помогает при сетевом сбое, таймауте, 5xx и 429; всё остальное сразу наружу. */
function classifyFailure(error: unknown): RetryDecision {
    if (error instanceof AprilConnectNetworkError) {
        const code = (error.cause as AprilConnectTransportCause | undefined)
            ?.code;
        return {
            retryable: code === undefined || !NO_RETRY_CODES.includes(code),
            reason: error.timeout ? 'таймаут' : `сеть ${code ?? 'без кода'}`,
        };
    }
    if (
        error instanceof AprilConnectRequestError &&
        (error.httpStatus === HTTP_TOO_MANY ||
            error.httpStatus >= HTTP_SERVER_ERROR)
    ) {
        return {
            retryable: true,
            reason: `HTTP ${error.httpStatus}`,
            retryAfterMs: error.retryAfterMs,
        };
    }
    return { retryable: false, reason: 'без повтора' };
}

function readHeader(headers: unknown, name: string): unknown {
    return typeof headers === 'object' && headers !== null
        ? (headers as Record<string, unknown>)[name]
        : undefined;
}

/**
 * Текст detail, если сервер прислал его строкой (обычный HTTPException
 * FastAPI); без ключа и не длиннее 300 знаков. Ключ вычищается до обреза:
 * обрезанный на середине его уже не найти.
 */
function stringDetail(
    data: unknown,
    redact: SecretRedactor,
): string | undefined {
    if (typeof data !== 'object' || data === null || !('detail' in data)) {
        return undefined;
    }
    const { detail } = data;
    if (typeof detail !== 'string') return undefined;
    const text = redact(detail).trim();
    return text === '' ? undefined : text.slice(0, 300);
}

/**
 * Разбор тела 422 (FastAPI): detail — список {loc, msg, type} или просто
 * строка. Мусор не роняет разбор: берём, что удалось, остальное пустое.
 */
function validationIssues(data: unknown): PayValidationIssue[] {
    if (typeof data !== 'object' || data === null || !('detail' in data)) {
        return [];
    }
    const { detail } = data;
    if (typeof detail === 'string') return [{ loc: [], msg: detail, type: '' }];
    if (!Array.isArray(detail)) {
        return typeof detail === 'object' && detail !== null
            ? [toIssue(detail)]
            : [];
    }
    const list: unknown[] = detail;
    return list.map(toIssue);
}

function toIssue(raw: unknown): PayValidationIssue {
    if (typeof raw === 'string') return { loc: [], msg: raw, type: '' };
    if (typeof raw !== 'object' || raw === null) {
        return { loc: [], msg: 'причина не указана', type: '' };
    }
    const loc: unknown[] =
        'loc' in raw && Array.isArray(raw.loc) ? raw.loc : [];
    return {
        loc: loc.filter(
            (part): part is string | number =>
                typeof part === 'string' || typeof part === 'number',
        ),
        msg:
            'msg' in raw && typeof raw.msg === 'string' && raw.msg !== ''
                ? raw.msg
                : 'причина не указана',
        type: 'type' in raw && typeof raw.type === 'string' ? raw.type : '',
    };
}

function isTimeout(error: unknown): boolean {
    return (
        isAxiosError(error) &&
        error.code !== undefined &&
        TIMEOUT_CODES.includes(error.code)
    );
}
