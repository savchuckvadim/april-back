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
    DadataNetworkError,
    DadataRateLimitError,
    DadataRequestError,
} from './dadata.errors';
import { DadataSettingsService } from './dadata-settings.service';
import type { DadataSuggestionsResponse } from './dadata.types';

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

    /** @returns suggestions[] ответа; ошибки — типизированные DadataError */
    async post<TData>(
        endpoint: DadataEndpoint,
        body: object,
    ): Promise<DadataSuggestionsResponse<TData>['suggestions']> {
        const { apiKey } = await this.settings.getCredentials();
        const response = await this.send<TData>(endpoint, body, apiKey);
        this.assertOk(response.status);
        return response.data?.suggestions ?? [];
    }

    private async send<TData>(
        endpoint: DadataEndpoint,
        body: object,
        apiKey: string,
    ): Promise<AxiosResponse<DadataSuggestionsResponse<TData>>> {
        try {
            return await firstValueFrom(
                this.http.post<DadataSuggestionsResponse<TData>>(
                    `${DADATA_BASE_URL}/${endpoint}`,
                    body,
                    {
                        timeout: DADATA_REQUEST_TIMEOUT_MS,
                        validateStatus: () => true,
                        headers: {
                            'Content-Type': 'application/json',
                            Accept: 'application/json',
                            Authorization: `Token ${apiKey}`,
                        },
                    },
                ),
            );
        } catch (error) {
            throw new DadataNetworkError(isTimeout(error));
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

function isTimeout(error: unknown): boolean {
    return (
        isAxiosError(error) &&
        error.code !== undefined &&
        TIMEOUT_CODES.includes(error.code)
    );
}
