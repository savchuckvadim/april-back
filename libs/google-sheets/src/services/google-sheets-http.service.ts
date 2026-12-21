import { Inject, Injectable, Optional } from '@nestjs/common';
import { EgressProxyService } from '@lib/egress-proxy';
import {
    GOOGLE_REQUEST_TIMEOUT_MS,
    GOOGLE_SHEETS_API_BASE,
    GOOGLE_SHEETS_ERROR,
    GOOGLE_UNAUTHENTICATED_STATUS,
    GOOGLE_WRITE_TIMEOUT_MS,
} from '../constants/google-sheets.const';
import {
    DEFAULT_GOOGLE_ENV,
    GOOGLE_ENV,
    type GoogleEnv,
} from '../lib/google-env';
import { attemptGoogleJson, googleQuery } from '../lib/google-fetch.util';
import {
    withGoogleRetries,
    type GoogleAttemptOutcome,
} from '../lib/google-retry.util';
import { GoogleSheetsError, googleHttpError } from '../lib/google-sheets.error';
import type { GoogleSheetsCallStats } from '../types/google-sheets-api.type';
import { GoogleAccessTokenService } from './google-access-token.service';
import { GoogleSheetsRateLimiter } from './google-sheets-rate-limiter.service';

/** Один вызов Sheets API к таблице. */
export interface GoogleSheetsCall {
    spreadsheetId: string;
    method: 'GET' | 'POST';
    /**
     * Хвост адреса после `/spreadsheets/{id}`: '', ':batchUpdate',
     * '/values:batchGet', '/values:batchUpdate'. Диапазоны — только в
     * query или теле, не в пути (кириллица и кавычки через прокси).
     */
    suffix: string;
    query?: Readonly<Record<string, string | readonly string[]>>;
    body?: unknown;
    /** Повтор безопасен (чтение, запись значений по адресу). */
    idempotent: boolean;
    /** Что делали — для текста ошибки. */
    what: string;
    /** Таймаут попытки; не задан — 60 с, у не идемпотентной записи — 190 с. */
    timeoutMs?: number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * HTTP к Sheets API: токен (`GoogleAccessTokenService`), один повтор с
 * новым токеном после 401, повторы 429/5xx с паузой (`withGoogleRetries`),
 * не чаще раза в секунду на таблицу, через исходящий прокси, если хост в
 * его списке. 400/403/404 не повторяются — ошибка с кодом причины.
 * Счётчики запросов — в `stats` вызывающего.
 */
@Injectable()
export class GoogleSheetsHttpService {
    private readonly env: GoogleEnv;

    constructor(
        private readonly tokens: GoogleAccessTokenService,
        private readonly egress: EgressProxyService,
        private readonly limiter: GoogleSheetsRateLimiter,
        @Optional() @Inject(GOOGLE_ENV) env?: GoogleEnv,
    ) {
        this.env = env ?? DEFAULT_GOOGLE_ENV;
    }

    /** Пойдут ли запросы к Sheets API через исходящий прокси. */
    viaProxy(): boolean {
        return this.egress.isProxied(GOOGLE_SHEETS_API_BASE);
    }

    async request(
        call: GoogleSheetsCall,
        stats: GoogleSheetsCallStats,
    ): Promise<unknown> {
        const url =
            `${GOOGLE_SHEETS_API_BASE}/${encodeURIComponent(call.spreadsheetId)}` +
            `${call.suffix}${googleQuery(call.query ?? {})}`;
        stats.viaProxy = stats.viaProxy || this.egress.isProxied(url);
        let refreshed = false;
        const attempt = async (): Promise<GoogleAttemptOutcome<unknown>> => {
            let outcome = await this.send(call, url, stats);
            if (
                outcome.kind === 'response' &&
                outcome.status === GOOGLE_UNAUTHENTICATED_STATUS &&
                !refreshed
            ) {
                refreshed = true;
                this.tokens.invalidate();
                stats.retries += 1;
                outcome = await this.send(call, url, stats);
            }
            return outcome;
        };
        const outcome = await withGoogleRetries(attempt, call.idempotent, {
            ...this.env,
            onRetry: () => {
                stats.retries += 1;
            },
        });
        if (outcome.kind === 'network') {
            throw new GoogleSheetsError(
                GOOGLE_SHEETS_ERROR.network,
                `Google Sheets ${call.what}: сеть — ${outcome.error.message}`,
            );
        }
        if (outcome.status >= 200 && outcome.status < 300) {
            // Не JSON-объект (страница прокси, пустое тело) — не ответ Google.
            if (!isObject(outcome.value)) {
                throw new GoogleSheetsError(
                    GOOGLE_SHEETS_ERROR.badResponse,
                    `Google Sheets ${call.what}: HTTP ${outcome.status}, но ответ не JSON-объект`,
                    outcome.status,
                );
            }
            return outcome.value;
        }
        throw googleHttpError(outcome.status, outcome.value, call.what);
    }

    private async send(
        call: GoogleSheetsCall,
        url: string,
        stats: GoogleSheetsCallStats,
    ): Promise<GoogleAttemptOutcome<unknown>> {
        await this.limiter.wait(call.spreadsheetId);
        const token = await this.tokens.accessToken();
        stats.requests += 1;
        const timeoutMs =
            call.timeoutMs ??
            (call.idempotent
                ? GOOGLE_REQUEST_TIMEOUT_MS
                : GOOGLE_WRITE_TIMEOUT_MS);
        return attemptGoogleJson(
            this.egress,
            url,
            {
                method: call.method,
                headers: {
                    Authorization: `Bearer ${token}`,
                    ...(call.body === undefined
                        ? {}
                        : { 'Content-Type': 'application/json' }),
                },
                ...(call.body === undefined
                    ? {}
                    : { body: JSON.stringify(call.body) }),
            },
            timeoutMs,
        );
    }
}
