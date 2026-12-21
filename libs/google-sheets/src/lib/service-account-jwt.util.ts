/**
 * JWT служебной учётной записи для обмена на токен доступа Google
 * (developers.google.com/identity/protocols/oauth2/service-account):
 * заголовок RS256 + kid = private_key_id, поля iss = client_email, scope,
 * aud = token_uri, iat, exp = iat + 3600. Подпись — `jsonwebtoken` (уже в
 * зависимостях). Чистая функция: момент — параметром.
 */
import * as jwt from 'jsonwebtoken';
import {
    GOOGLE_JWT_LIFETIME_SECONDS,
    GOOGLE_SHEETS_SCOPE,
} from '../constants/google-sheets.const';
import type { GoogleServiceAccountKey } from '../types/google-service-account-key.type';

/** Поля JWT обмена (для тестов и журнала без подписи). */
export interface ServiceAccountJwtClaims {
    iss: string;
    scope: string;
    aud: string;
    iat: number;
    exp: number;
}

/** Поля JWT на момент `nowSeconds` (секунды Unix). */
export function serviceAccountJwtClaims(
    key: Pick<GoogleServiceAccountKey, 'client_email' | 'token_uri'>,
    nowSeconds: number,
    scope: string = GOOGLE_SHEETS_SCOPE,
): ServiceAccountJwtClaims {
    return {
        iss: key.client_email,
        scope,
        aud: key.token_uri,
        iat: nowSeconds,
        exp: nowSeconds + GOOGLE_JWT_LIFETIME_SECONDS,
    };
}

/** Подписанный JWT (RS256, kid = private_key_id). */
export function signServiceAccountJwt(
    key: GoogleServiceAccountKey,
    nowSeconds: number,
    scope: string = GOOGLE_SHEETS_SCOPE,
): string {
    return jwt.sign(
        { ...serviceAccountJwtClaims(key, nowSeconds, scope) },
        key.private_key,
        { algorithm: 'RS256', keyid: key.private_key_id },
    );
}
