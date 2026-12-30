import { Injectable } from '@nestjs/common';
import { portalHost } from '../lib/portal-address.util';
import {
    BX_NETWORK_ERROR,
    MarketplaceBxClient,
    MarketplaceBxMethod,
} from './marketplace-bx.client';

/** Сервер авторизации Битрикса. Адрес постоянный, из запроса его не берём. */
const AUTH_SERVER_HOST = 'oauth.bitrix24.tech';

/** Кому выдан токен; null — сервер это поле не назвал. */
export interface TokenOwner {
    host: string | null;
    memberId: string | null;
    /** Код приложения (client_id), которое получило токен */
    clientId: string | null;
}

export type TokenOwnerResult =
    | { ok: true; owner: TokenOwner }
    /** unavailable: сервер не ответил, а не отверг токен. */
    | { ok: false; unavailable: boolean };

/**
 * Какому порталу и приложению выдан access_token — со слов самого Битрикса.
 *
 * `app.info` на сервере авторизации — способ, которым подлинность токена
 * проверяет и официальный SDK Битрикса (b24phpsdk,
 * guardValidateCurrentAuthToken: сверка `install.uri` с адресом портала).
 * Адрес из запроса здесь не участвует, поэтому ответу можно верить.
 */
@Injectable()
export class BitrixAuthServerClient {
    constructor(private readonly bx: MarketplaceBxClient) {}

    async findTokenOwner(accessToken: string): Promise<TokenOwnerResult> {
        const response = await this.bx.call(
            AUTH_SERVER_HOST,
            accessToken,
            MarketplaceBxMethod.APP_INFO,
            {},
        );
        if (!response.ok) {
            // Отказ всегда приходит с кодом ошибки; без него — сбой сервера.
            return {
                ok: false,
                unavailable:
                    !response.error || response.error === BX_NETWORK_ERROR,
            };
        }
        const token = recordOf(response.result);
        const install = recordOf(token.install);
        return {
            ok: true,
            owner: {
                host: portalHost(textOf(install.uri)),
                memberId: textOf(install.member_id),
                clientId: textOf(token.client_id),
            },
        };
    }
}

function recordOf(value: unknown): Record<string, unknown> {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : {};
}

function textOf(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null;
}
