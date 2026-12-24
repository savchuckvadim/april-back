import { HttpService } from '@nestjs/axios';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { type AxiosResponse, isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import {
    DADATA_BASE_URL,
    DADATA_RETRY_POLICY,
    type DadataEndpoint,
} from './dadata.constants';
import {
    DadataAuthError,
    DadataBadResponseError,
    DadataNetworkError,
    DadataRateLimitError,
    DadataRequestError,
    type DadataTransportCause,
} from './dadata.errors';
import {
    DADATA_RETRY_RUNTIME,
    DEFAULT_RETRY_RUNTIME,
    parseRetryAfterMs,
    type RetryDecision,
    type RetryRuntime,
    runWithRetry,
} from './dadata-retry';
import { DadataSettingsService } from './dadata-settings.service';
import { isRecord } from './dadata.guards';

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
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

/**
 * Единственное место, где мы ходим в сеть: POST к DaData с ключом и разбором
 * статусов. Запросы только читают, поэтому сетевой сбой, таймаут, 5xx и 429
 * повторяются (до 3 попыток в общем бюджете времени); остальные ошибки нет.
 */
@Injectable()
export class DadataHttpTransport {
    private readonly logger = new Logger(DadataHttpTransport.name);

    constructor(
        private readonly http: HttpService,
        private readonly settings: DadataSettingsService,
        @Optional()
        @Inject(DADATA_RETRY_RUNTIME)
        private readonly runtime: RetryRuntime = DEFAULT_RETRY_RUNTIME,
    ) {}

    /**
     * @returns элементы suggestions[] ответа; поле data не проверено по
     *   содержимому (это делает клиент type guard-ами). Элементы, не являющиеся
     *   объектами с data, отбрасываются.
     * @throws DadataBadResponseError ответ 2xx без массива suggestions
     */
    async post(
        endpoint: DadataEndpoint,
        body: object,
    ): Promise<DadataSuggestionItem[]> {
        const { apiKey } = await this.settings.getCredentials();
        return runWithRetry({
            policy: DADATA_RETRY_POLICY,
            runtime: this.runtime,
            run: async timeoutMs => {
                const response = await this.send(
                    endpoint,
                    body,
                    apiKey,
                    timeoutMs,
                );
                this.assertOk(response);
                return parseSuggestions(response.data);
            },
            classify: classifyFailure,
            onRetry: (attempt, reason) =>
                this.logger.warn(
                    `DaData ${endpoint}: повтор, попытка ${attempt} из ${DADATA_RETRY_POLICY.maxAttempts}, причина: ${reason}`,
                ),
        });
    }

    private async send(
        endpoint: DadataEndpoint,
        body: object,
        apiKey: string,
        timeoutMs: number,
    ): Promise<AxiosResponse<unknown>> {
        try {
            return await firstValueFrom(
                this.http.post<unknown>(
                    `${DADATA_BASE_URL}/${endpoint}`,
                    body,
                    {
                        timeout: timeoutMs,
                        validateStatus: () => true,
                        // за редиректами не идём: ключ и тело не должны уйти на другой адрес
                        maxRedirects: 0,
                        headers: {
                            'Content-Type': 'application/json',
                            Accept: 'application/json',
                            Authorization: `Token ${apiKey}`,
                        },
                    },
                ),
            );
        } catch (error) {
            throw new DadataNetworkError(isTimeout(error), error);
        }
    }

    private assertOk(response: AxiosResponse<unknown>): void {
        const { status } = response;
        if (status >= 200 && status < 300) return;
        if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) {
            throw new DadataAuthError(status);
        }
        const retryAfterMs = parseRetryAfterMs(
            readHeader(response.headers, 'retry-after'),
        );
        if (status === HTTP_TOO_MANY) {
            throw new DadataRateLimitError(retryAfterMs);
        }
        throw new DadataRequestError(status, retryAfterMs);
    }
}

/** Повтор помогает при сетевом сбое, таймауте, 5xx и 429; всё остальное сразу наружу. */
function classifyFailure(error: unknown): RetryDecision {
    if (error instanceof DadataNetworkError) {
        const code = causeCode(error);
        return {
            retryable: code === undefined || !NO_RETRY_CODES.includes(code),
            reason: error.timeout ? 'таймаут' : `сеть ${code ?? 'без кода'}`,
        };
    }
    if (error instanceof DadataRateLimitError) {
        return {
            retryable: true,
            reason: 'HTTP 429',
            retryAfterMs: error.retryAfterMs,
        };
    }
    if (
        error instanceof DadataRequestError &&
        error.httpStatus >= HTTP_SERVER_ERROR
    ) {
        return {
            retryable: true,
            reason: `HTTP ${error.httpStatus}`,
            retryAfterMs: error.retryAfterMs,
        };
    }
    return { retryable: false, reason: 'без повтора' };
}

function causeCode(error: DadataNetworkError): string | undefined {
    const cause = error.cause as DadataTransportCause | undefined;
    return cause?.code;
}

function readHeader(headers: unknown, name: string): unknown {
    return isRecord(headers) ? headers[name] : undefined;
}

/** Элемент suggestions: data ещё не проверена по содержимому. */
export interface DadataSuggestionItem {
    data: unknown;
}

function parseSuggestions(data: unknown): DadataSuggestionItem[] {
    if (!isRecord(data) || !Array.isArray(data.suggestions)) {
        throw new DadataBadResponseError('нет массива suggestions');
    }
    const items: DadataSuggestionItem[] = [];
    const list: unknown[] = data.suggestions;
    for (const item of list) {
        if (isRecord(item) && isRecord(item.data)) {
            items.push({ data: item.data });
        }
    }
    return items;
}

function isTimeout(error: unknown): boolean {
    return (
        isAxiosError(error) &&
        error.code !== undefined &&
        TIMEOUT_CODES.includes(error.code)
    );
}
