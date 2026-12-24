import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EgressProxyService } from '@lib/egress-proxy';
import {
    GOOGLE_JWT_BEARER_GRANT,
    GOOGLE_SHEETS_ERROR,
    GOOGLE_TOKEN_REFRESH_MARGIN_SECONDS,
} from '../constants/google-sheets.const';
import {
    DEFAULT_GOOGLE_ENV,
    GOOGLE_ENV,
    type GoogleEnv,
} from '../lib/google-env';
import { attemptGoogleJson } from '../lib/google-fetch.util';
import { withGoogleRetries } from '../lib/google-retry.util';
import {
    GoogleSheetsError,
    parseGoogleErrorBody,
    tokenErrorCode,
} from '../lib/google-sheets.error';
import { signServiceAccountJwt } from '../lib/service-account-jwt.util';
import { GoogleServiceAccountKeyReader } from './google-service-account-key.reader';

/** Токен в памяти: до какого момента годен и под каким ключом получен. */
interface CachedToken {
    token: string;
    /** Момент (мс), после которого токен считается истёкшим (с запасом). */
    expiresAt: number;
    keyId: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Токен доступа Google для служебной учётной записи: подписанный JWT
 * (RS256) меняется на access_token (POST token_uri, grant jwt-bearer) и
 * держится В ПАМЯТИ процесса до `expires_in − 120 с` — в Redis не кладём:
 * токен даёт запись в таблицы клиентов, а обмен раз в час на процесс
 * ничего не стоит. Параллельные вызовы делят один обмен; `invalidate()` —
 * после 401 (один повтор с новым токеном делает вызывающий). Обмен — через
 * исходящий прокси, если `.googleapis.com` в его списке.
 */
@Injectable()
export class GoogleAccessTokenService {
    private readonly logger = new Logger(GoogleAccessTokenService.name);
    private readonly env: GoogleEnv;
    private cached: CachedToken | null = null;
    private inflight: Promise<string> | null = null;

    constructor(
        private readonly keys: GoogleServiceAccountKeyReader,
        private readonly egress: EgressProxyService,
        @Optional() @Inject(GOOGLE_ENV) env?: GoogleEnv,
    ) {
        this.env = env ?? DEFAULT_GOOGLE_ENV;
    }

    /** Действующий токен (из памяти или новый обмен). */
    async accessToken(): Promise<string> {
        const key = await this.keys.read();
        const cached = this.cached;
        if (
            cached &&
            cached.keyId === key.private_key_id &&
            cached.expiresAt > this.env.now()
        ) {
            return cached.token;
        }
        if (!this.inflight) {
            this.inflight = this.exchange().finally(() => {
                this.inflight = null;
            });
        }
        return this.inflight;
    }

    /** Забыть токен (Google ответил 401). */
    invalidate(): void {
        this.cached = null;
    }

    private async exchange(): Promise<string> {
        const key = await this.keys.read();
        const nowSeconds = Math.floor(this.env.now() / 1000);
        const body = new URLSearchParams({
            grant_type: GOOGLE_JWT_BEARER_GRANT,
            assertion: signServiceAccountJwt(key, nowSeconds),
        }).toString();
        const outcome = await withGoogleRetries(
            () =>
                attemptGoogleJson(this.egress, key.token_uri, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                    },
                    body,
                }),
            true,
            this.env,
        );
        if (outcome.kind === 'network') {
            throw new GoogleSheetsError(
                GOOGLE_SHEETS_ERROR.network,
                `Google не выдал токен: сеть — ${outcome.error.message}`,
            );
        }
        const value = outcome.value;
        const token =
            isObject(value) && typeof value.access_token === 'string'
                ? value.access_token
                : null;
        if (outcome.status !== 200 || !token) {
            const parsed = parseGoogleErrorBody(value);
            const code = tokenErrorCode(outcome.status, parsed.status);
            throw new GoogleSheetsError(
                code,
                `Google не выдал токен: HTTP ${outcome.status}` +
                    (parsed.status ? ` — ${parsed.status}` : '') +
                    (parsed.message ? `: ${parsed.message}` : '') +
                    (code === GOOGLE_SHEETS_ERROR.network
                        ? ' (ответ не от OAuth Google — проверьте исходящий прокси и его список хостов)'
                        : ''),
                outcome.status,
                parsed.status,
            );
        }
        const expiresIn =
            isObject(value) && typeof value.expires_in === 'number'
                ? value.expires_in
                : 0;
        const lifetimeMs =
            Math.max(0, expiresIn - GOOGLE_TOKEN_REFRESH_MARGIN_SECONDS) * 1000;
        this.cached = {
            token,
            expiresAt: this.env.now() + lifetimeMs,
            keyId: key.private_key_id,
        };
        this.logger.log(
            `Google: токен доступа получен для ${key.client_email}, годен ${Math.round(lifetimeMs / 60_000)} мин`,
        );
        return token;
    }
}
