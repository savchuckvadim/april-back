/**
 * Одна попытка HTTP-запроса к Google: через исходящий прокси, если хост в
 * его списке (`EgressProxyService.fetch`), с таймаутом; тело ответа — JSON
 * (не JSON — текст). Сетевой сбой не бросается, а возвращается исходом —
 * решение о повторе принимает `withGoogleRetries`.
 */
import { GOOGLE_REQUEST_TIMEOUT_MS } from '../constants/google-sheets.const';
import type { GoogleAttemptOutcome } from './google-retry.util';

/** Чем ходить наружу: `EgressProxyService` подходит как есть. */
export interface GoogleFetcher {
    fetch(url: string, init?: RequestInit): Promise<Response>;
    isProxied(url: string): boolean;
}

/** Тело ответа: JSON, иначе текст как есть (пусто — null). */
function parseBody(text: string): unknown {
    if (!text) return null;
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return text;
    }
}

export async function attemptGoogleJson(
    fetcher: GoogleFetcher,
    url: string,
    init: RequestInit,
    timeoutMs: number = GOOGLE_REQUEST_TIMEOUT_MS,
): Promise<GoogleAttemptOutcome<unknown>> {
    try {
        const response = await fetcher.fetch(url, {
            ...init,
            signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await response.text();
        return {
            kind: 'response',
            status: response.status,
            value: parseBody(text),
        };
    } catch (error) {
        return {
            kind: 'network',
            error: error instanceof Error ? error : new Error(String(error)),
        };
    }
}

/** Строка запроса: значения кодируются целиком (пробел — %20), массив — повтором. */
export function googleQuery(
    params: Readonly<Record<string, string | readonly string[]>>,
): string {
    const parts = Object.entries(params).flatMap(([name, value]) =>
        (typeof value === 'string' ? [value] : value).map(
            item => `${name}=${encodeURIComponent(item)}`,
        ),
    );
    return parts.length ? `?${parts.join('&')}` : '';
}
