/**
 * Ошибка транспорта Google Sheets: код причины (константы), HTTP-статус и
 * уточнение Google (`status`/`details[].reason` или `error` токена).
 * Русские тексты для людей пишет потребитель по коду. Разбор тела ответа
 * Google — чистые функции.
 */
import {
    GOOGLE_OAUTH_AUTH_ERRORS,
    GOOGLE_RATE_LIMIT_STATUS,
    GOOGLE_SERVICE_DISABLED_REASON,
    GOOGLE_SHEETS_ERROR,
    type GoogleSheetsErrorCode,
} from '../constants/google-sheets.const';

export class GoogleSheetsError extends Error {
    constructor(
        readonly code: GoogleSheetsErrorCode,
        message: string,
        readonly httpStatus: number | null = null,
        readonly reason: string | null = null,
    ) {
        super(message);
        this.name = 'GoogleSheetsError';
    }
}

export const isGoogleSheetsError = (
    error: unknown,
): error is GoogleSheetsError => error instanceof GoogleSheetsError;

/** Разобранное тело ошибки Google (Sheets API и обмен токена). */
export interface GoogleErrorBody {
    message: string | null;
    /** status Sheets API (PERMISSION_DENIED…) или error токена (invalid_grant…). */
    status: string | null;
    /** details[].reason (SERVICE_DISABLED…). */
    reason: string | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const textOf = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : null;

/** Первый details[].reason ошибки Sheets API. */
function reasonOf(details: unknown): string | null {
    if (!Array.isArray(details)) return null;
    for (const detail of details) {
        if (isObject(detail)) {
            const reason = textOf(detail.reason);
            if (reason) return reason;
        }
    }
    return null;
}

/**
 * Тело ошибки → поля: Sheets API — `{error:{code,message,status,details}}`,
 * обмен токена — `{error, error_description}`; чужое — пусто.
 */
export function parseGoogleErrorBody(body: unknown): GoogleErrorBody {
    if (!isObject(body)) return { message: null, status: null, reason: null };
    const { error } = body;
    if (isObject(error)) {
        return {
            message: textOf(error.message),
            status: textOf(error.status),
            reason: reasonOf(error.details),
        };
    }
    return {
        message: textOf(body.error_description),
        status: textOf(error),
        reason: null,
    };
}

/** HTTP-статус Sheets API → код причины. */
export function errorCodeOfStatus(
    status: number,
    reason: string | null,
): GoogleSheetsErrorCode {
    if (status === 401) return GOOGLE_SHEETS_ERROR.auth;
    if (status === 403) {
        return reason === GOOGLE_SERVICE_DISABLED_REASON
            ? GOOGLE_SHEETS_ERROR.apiDisabled
            : GOOGLE_SHEETS_ERROR.forbidden;
    }
    if (status === 404) return GOOGLE_SHEETS_ERROR.notFound;
    if (status === GOOGLE_RATE_LIMIT_STATUS) {
        return GOOGLE_SHEETS_ERROR.rateLimited;
    }
    if (status >= 500) return GOOGLE_SHEETS_ERROR.server;
    return GOOGLE_SHEETS_ERROR.badRequest;
}

/** Ошибка HTTP-ответа Sheets API по статусу и телу. */
export function googleHttpError(
    status: number,
    body: unknown,
    what: string,
): GoogleSheetsError {
    const parsed = parseGoogleErrorBody(body);
    const details = [parsed.status, parsed.reason, parsed.message]
        .filter((part): part is string => part !== null)
        .join(': ');
    return new GoogleSheetsError(
        errorCodeOfStatus(status, parsed.reason),
        `Google Sheets ${what}: HTTP ${status}${details ? ` — ${details}` : ''}`,
        status,
        parsed.reason ?? parsed.status,
    );
}

/**
 * Итог обмена токена → код причины: 429 — квота, 5xx — сбой Google,
 * 400/401 с OAuth-ошибкой ключа — «ключ», 200 без токена — ответ не той
 * формы, прочее (403/404 без OAuth-тела) — маршрут: прокси или сеть.
 */
export function tokenErrorCode(
    status: number,
    oauthError: string | null,
): GoogleSheetsErrorCode {
    if (status === GOOGLE_RATE_LIMIT_STATUS)
        return GOOGLE_SHEETS_ERROR.rateLimited;
    if (status >= 500) return GOOGLE_SHEETS_ERROR.server;
    if (status === 200) return GOOGLE_SHEETS_ERROR.badResponse;
    if (
        (status === 400 || status === 401) &&
        oauthError !== null &&
        GOOGLE_OAUTH_AUTH_ERRORS.includes(oauthError)
    ) {
        return GOOGLE_SHEETS_ERROR.auth;
    }
    return GOOGLE_SHEETS_ERROR.network;
}
