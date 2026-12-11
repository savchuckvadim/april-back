import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { type AxiosResponse, isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import {
    APRIL_CONNECT_API_KEY_HEADER,
    APRIL_CONNECT_REQUEST_TIMEOUT_MS,
} from './april-connect.constants';
import {
    AprilConnectAuthError,
    AprilConnectNetworkError,
    AprilConnectRequestError,
    AprilConnectValidationError,
} from './april-connect.errors';
import { AprilConnectSettingsService } from './april-connect-settings.service';
import type { PayValidationErrorBody } from './pay.types';

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_UNPROCESSABLE = 422;
const TIMEOUT_CODES = ['ECONNABORTED', 'ETIMEDOUT', 'ERR_CANCELED'];

/** Единственное место, где мы ходим в сеть: POST к серверу оплат с ключом и разбором статусов. */
@Injectable()
export class AprilConnectHttpTransport {
    constructor(
        private readonly http: HttpService,
        private readonly settings: AprilConnectSettingsService,
    ) {}

    /** @returns тело ответа 2xx; ошибки — классы из april-connect.errors.ts */
    async post<TResponse>(path: string, body: object): Promise<TResponse> {
        const { baseUrl, apiKey } = await this.settings.getCredentials();
        const response = await this.send(`${baseUrl}${path}`, body, apiKey);
        assertOk(response);
        return response.data as TResponse;
    }

    private async send(
        url: string,
        body: object,
        apiKey: string,
    ): Promise<AxiosResponse<unknown>> {
        try {
            return await firstValueFrom(
                this.http.post<unknown>(url, body, {
                    timeout: APRIL_CONNECT_REQUEST_TIMEOUT_MS,
                    validateStatus: () => true,
                    headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                        [APRIL_CONNECT_API_KEY_HEADER]: apiKey,
                    },
                }),
            );
        } catch (error) {
            throw new AprilConnectNetworkError(isTimeout(error));
        }
    }
}

function assertOk(response: AxiosResponse<unknown>): void {
    const { status } = response;
    if (status >= 200 && status < 300) return;
    if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) {
        throw new AprilConnectAuthError(status);
    }
    if (status === HTTP_UNPROCESSABLE) {
        throw new AprilConnectValidationError(validationIssues(response.data));
    }
    throw new AprilConnectRequestError(status);
}

function validationIssues(
    data: unknown,
): NonNullable<PayValidationErrorBody['detail']> {
    if (typeof data !== 'object' || data === null) return [];
    const { detail } = data as PayValidationErrorBody;
    return Array.isArray(detail) ? detail : [];
}

function isTimeout(error: unknown): boolean {
    return (
        isAxiosError(error) &&
        error.code !== undefined &&
        TIMEOUT_CODES.includes(error.code)
    );
}
