import { Injectable } from '@nestjs/common';
import {
    APRIL_CONNECT_HEALTH_ENDPOINTS,
    APRIL_CONNECT_HEALTH_RETRY_POLICY,
    APRIL_CONNECT_READY_RETRY_POLICY,
} from './april-connect.constants';
import {
    AprilConnectAuthError,
    AprilConnectError,
    AprilConnectKeyNotConfiguredError,
    AprilConnectNetworkError,
    AprilConnectRequestError,
    type AprilConnectTransportCause,
} from './april-connect.errors';
import { AprilConnectHttpTransport } from './april-connect-http.transport';
import type { RetryPolicy } from './april-connect-retry';
import {
    type AprilConnectCredentials,
    AprilConnectSettingsService,
} from './april-connect-settings.service';
import { clipText, parseHealthBody, parseReadyChecks } from './health.response';
import type {
    AprilConnectHealthProbe,
    AprilConnectHealthReport,
    AprilConnectReadyCheck,
    AprilConnectReadyProbe,
} from './health.types';

/** /api/ready отвечает 503 с тем же телом, если упала любая его проверка. */
const HTTP_SERVICE_UNAVAILABLE = 503;

export const APRIL_CONNECT_KEY_NOT_SET_REASON =
    'Ключ april-connect не задан в настройках (APRIL_CONNECT_PAY_API_KEY)';
const NOT_CHECKED = 'Не проверялось';

/**
 * Проверка здоровья сервера оплат: /api/health (жив и принял ключ) и
 * /api/ready (настройки магазина, БД, ЮKassa) параллельно. Никогда не
 * бросает: любой сбой — отчёт с ok=false и причиной по-русски. Ключа нет —
 * сервер не опрашивается (configured=false). Ключ в отчёт не попадает,
 * даже если сервер вернул его в теле.
 */
@Injectable()
export class AprilConnectHealthClient {
    constructor(
        private readonly settings: AprilConnectSettingsService,
        private readonly transport: AprilConnectHttpTransport,
    ) {}

    async check(): Promise<AprilConnectHealthReport> {
        const started = Date.now();
        const checkedAt = new Date(started).toISOString();
        let credentials: AprilConnectCredentials;
        try {
            credentials = await this.settings.getCredentials();
        } catch (error) {
            const configured = !(
                error instanceof AprilConnectKeyNotConfiguredError
            );
            return {
                checkedAt,
                durationMs: Date.now() - started,
                server: null,
                configured,
                ok: false,
                error: settingsFailure(error),
                health: {
                    ok: false,
                    httpStatus: null,
                    version: null,
                    serverTime: null,
                    error: NOT_CHECKED,
                    durationMs: 0,
                },
                ready: {
                    ok: false,
                    httpStatus: null,
                    checks: [],
                    error: NOT_CHECKED,
                    durationMs: 0,
                },
            };
        }
        const scrub = secretScrubber(credentials.apiKey);
        const [health, ready] = await Promise.all([
            this.probeHealth(credentials, scrub),
            this.probeReady(credentials, scrub),
        ]);
        return {
            checkedAt,
            durationMs: Date.now() - started,
            server: hostOf(credentials.baseUrl),
            configured: true,
            ok: health.ok && ready.ok,
            error: null,
            health,
            ready,
        };
    }

    private async probeHealth(
        credentials: AprilConnectCredentials,
        scrub: Scrub,
    ): Promise<AprilConnectHealthProbe> {
        const started = Date.now();
        const policy = APRIL_CONNECT_HEALTH_RETRY_POLICY;
        try {
            const response = await this.transport.get(
                APRIL_CONNECT_HEALTH_ENDPOINTS.health,
                { credentials, policy },
            );
            const body = parseHealthBody(response.data);
            return {
                ok: true,
                httpStatus: response.status,
                version: scrub(body.version),
                serverTime: scrub(body.serverTime),
                error: null,
                durationMs: Date.now() - started,
            };
        } catch (error) {
            return {
                ok: false,
                httpStatus: httpStatusOf(error),
                version: null,
                serverTime: null,
                error: scrub(describeFailure(error, policy)),
                durationMs: Date.now() - started,
            };
        }
    }

    private async probeReady(
        credentials: AprilConnectCredentials,
        scrub: Scrub,
    ): Promise<AprilConnectReadyProbe> {
        const started = Date.now();
        const policy = APRIL_CONNECT_READY_RETRY_POLICY;
        try {
            const response = await this.transport.get(
                APRIL_CONNECT_HEALTH_ENDPOINTS.ready,
                {
                    credentials,
                    policy,
                    acceptStatuses: [HTTP_SERVICE_UNAVAILABLE],
                },
            );
            const checks = parseReadyChecks(response.data).map(check => ({
                name: scrub(check.name) ?? check.name,
                ok: check.ok,
                detail: scrub(check.detail),
            }));
            const ok = response.status >= 200 && response.status < 300;
            return {
                ok,
                httpStatus: response.status,
                checks,
                error: ok ? null : notReadyReason(response.status, checks),
                durationMs: Date.now() - started,
            };
        } catch (error) {
            return {
                ok: false,
                httpStatus: httpStatusOf(error),
                checks: [],
                error: scrub(describeFailure(error, policy)),
                durationMs: Date.now() - started,
            };
        }
    }
}

type Scrub = (text: string | null) => string | null;

/** Убирает ключ из текстов ответа сервера: сервер мог вернуть его эхом. */
function secretScrubber(secret: string): Scrub {
    return text =>
        text === null || secret === '' ? text : text.split(secret).join('***');
}

/** Хост сервера из адреса настроек; путь, логин и ключ не берутся. */
function hostOf(baseUrl: string): string | null {
    try {
        return new URL(baseUrl).host || null;
    } catch {
        return null;
    }
}

function settingsFailure(error: unknown): string {
    if (error instanceof AprilConnectKeyNotConfiguredError) {
        return APRIL_CONNECT_KEY_NOT_SET_REASON;
    }
    if (error instanceof AprilConnectError) {
        return clipText(error.message) ?? NOT_CHECKED;
    }
    const message = error instanceof Error ? error.message : '';
    return (
        clipText(`Настройки сервера оплат не прочитаны: ${message}`) ??
        NOT_CHECKED
    );
}

function httpStatusOf(error: unknown): number | null {
    return error instanceof AprilConnectAuthError ||
        error instanceof AprilConnectRequestError
        ? error.httpStatus
        : null;
}

/** Причина сбоя опроса по-русски, без заголовков запроса и ключа. */
function describeFailure(error: unknown, policy: RetryPolicy): string {
    if (error instanceof AprilConnectAuthError) {
        return `Сервер не принял ключ (HTTP ${error.httpStatus})`;
    }
    if (error instanceof AprilConnectNetworkError) {
        if (error.timeout) {
            return `Сервер не ответил за ${policy.attemptTimeoutMs / 1000} с`;
        }
        const code = (error.cause as AprilConnectTransportCause | undefined)
            ?.code;
        return `Сервер недоступен (сетевая ошибка${code ? ` ${code}` : ''})`;
    }
    if (error instanceof AprilConnectError) {
        return clipText(error.message) ?? 'Ошибка запроса к серверу оплат';
    }
    const message = error instanceof Error ? error.message : '';
    return (
        clipText(`Непредвиденная ошибка проверки: ${message}`) ??
        'Непредвиденная ошибка проверки'
    );
}

function notReadyReason(
    status: number,
    checks: readonly AprilConnectReadyCheck[],
): string {
    const failed = checks.filter(check => !check.ok).map(check => check.name);
    return failed.length > 0
        ? `Сервер не готов (HTTP ${status}), не прошли проверки: ${failed.join(', ')}`
        : `Сервер не готов (HTTP ${status}), какие проверки не прошли — по ответу не понять`;
}
