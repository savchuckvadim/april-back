import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { type AxiosResponse, isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import {
    DADATA_BASE_URL,
    DADATA_REQUEST_TIMEOUT_MS,
    type DadataEndpoint,
} from './dadata.constants';
import {
    DadataAuthError,
    DadataBadResponseError,
    DadataNetworkError,
    DadataRateLimitError,
    DadataRequestError,
} from './dadata.errors';
import { DadataSettingsService } from './dadata-settings.service';
import { isRecord } from './dadata.guards';

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_TOO_MANY = 429;
const TIMEOUT_CODES = ['ECONNABORTED', 'ETIMEDOUT', 'ERR_CANCELED'];

/** Единственное место, где мы ходим в сеть: POST к DaData с ключом и разбором статусов. */
@Injectable()
export class DadataHttpTransport {
    constructor(
        private readonly http: HttpService,
        private readonly settings: DadataSettingsService,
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
        const response = await this.send(endpoint, body, apiKey);
        this.assertOk(response.status);
        return parseSuggestions(response.data);
    }

    private async send(
        endpoint: DadataEndpoint,
        body: object,
        apiKey: string,
    ): Promise<AxiosResponse<unknown>> {
        try {
            return await firstValueFrom(
                this.http.post<unknown>(
                    `${DADATA_BASE_URL}/${endpoint}`,
                    body,
                    {
                        timeout: DADATA_REQUEST_TIMEOUT_MS,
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

    private assertOk(status: number): void {
        if (status >= 200 && status < 300) return;
        if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) {
            throw new DadataAuthError(status);
        }
        if (status === HTTP_TOO_MANY) throw new DadataRateLimitError();
        throw new DadataRequestError(status);
    }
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
