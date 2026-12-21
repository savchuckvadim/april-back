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
import type { PayValidationIssue } from './pay.types';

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

    /**
     * @returns тело ответа 2xx как есть (форму проверяет вызывающий);
     *   ошибки — классы из april-connect.errors.ts
     */
    async post(path: string, body: object): Promise<unknown> {
        const { baseUrl, apiKey } = await this.settings.getCredentials();
        const response = await this.send(`${baseUrl}${path}`, body, apiKey);
        assertOk(response);
        return response.data;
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
                    // за редиректами не идём: ключ и тело не должны уйти на другой адрес
                    maxRedirects: 0,
                    headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                        [APRIL_CONNECT_API_KEY_HEADER]: apiKey,
                    },
                }),
            );
        } catch (error) {
            throw new AprilConnectNetworkError(isTimeout(error), error);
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
    throw new AprilConnectRequestError(status, stringDetail(response.data));
}

/** Текст detail, если сервер прислал его строкой (обычный HTTPException FastAPI); не длиннее 300 знаков. */
function stringDetail(data: unknown): string | undefined {
    if (typeof data !== 'object' || data === null || !('detail' in data)) {
        return undefined;
    }
    const { detail } = data;
    if (typeof detail !== 'string' || detail.trim() === '') return undefined;
    return detail.trim().slice(0, 300);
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
