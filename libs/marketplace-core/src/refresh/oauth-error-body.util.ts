import {
    MarketplaceTokenError,
    MarketplaceTokenErrorCode,
} from '../domain/marketplace-token.errors';

/** Ответ OAuth-сервера Битрикса на refresh: пара токенов или ошибка */
export interface BitrixOAuthTokenResponse {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
}

/**
 * Тело ошибки OAuth: 4xx от oauth-сервера axios выбрасывает исключением —
 * error=invalid_grant достаём из ответа; сеть — network_error.
 */
export function extractOAuthErrorBody(
    error: unknown,
): BitrixOAuthTokenResponse {
    if (
        typeof error === 'object' &&
        error !== null &&
        'response' in error &&
        typeof (error as { response?: { data?: unknown } }).response?.data ===
            'object'
    ) {
        return (error as { response: { data: BitrixOAuthTokenResponse } })
            .response.data;
    }
    return {
        error: 'network_error',
        error_description:
            error instanceof Error ? error.message : String(error),
    };
}

/** Типизированная ошибка refresh: чужие ключи ≠ недействительный refresh ≠ сеть */
export function refreshErrorFromResponse(
    error: string | undefined,
    detail: string,
): MarketplaceTokenError {
    if (error === 'wrong_client') {
        return new MarketplaceTokenError(
            MarketplaceTokenErrorCode.APP_KEYS_INVALID,
            'Битрикс отверг ключи приложения: client_id/client_secret не от приложения, установленного на портале',
        );
    }
    if (error === 'invalid_grant') {
        return new MarketplaceTokenError(
            MarketplaceTokenErrorCode.REFRESH_INVALID,
            'refresh_token недействителен (приложение давно не открывали — он живёт 180 дней — или его уже использовал другой запрос) — попросите клиента открыть приложение',
        );
    }
    return new MarketplaceTokenError(
        MarketplaceTokenErrorCode.OAUTH_UNAVAILABLE,
        `OAuth-сервер Битрикса недоступен: ${detail}`,
    );
}
