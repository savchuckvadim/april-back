/**
 * Разбор параметров установки маркетплейс-приложения Битрикс24.
 *
 * Битрикс доставляет токены двумя независимыми каналами (могут прийти оба):
 *  - событие ONAPPINSTALL (server-to-server): токены в поле `auth` — Битрикс
 *    шлёт его полями формы `auth[access_token]=…`;
 *  - открытие iframe мастера установки (PLACEMENT=DEFAULT): токены в
 *    POST-полях AUTH_ID / REFRESH_ID / AUTH_EXPIRES.
 *
 * Утилиты чистые (без Nest/HTTP) — покрываются unit-тестами напрямую.
 */

import { portalHost } from './portal-address.util';

export type BitrixInstallRequestSource = Record<string, unknown> | undefined;

export enum InstallChannel {
    /** Событие ONAPPINSTALL (server-to-server callback) */
    EVENT = 'event',
    /** Открытие iframe мастера установки (PLACEMENT=DEFAULT) */
    PLACEMENT = 'placement',
    /** DTO от фронта (front/apps/bitrix перед installFinish) */
    FRONT = 'front',
    /** Открытие приложения/плейсмента (каждый запуск iframe) */
    OPEN = 'open',
    /** Канал не распознан */
    UNKNOWN = 'unknown',
}

export interface BitrixInstallTokenPayload {
    channel: InstallChannel;
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    /** Имя хоста портала; не адрес (мусор в запросе) — поля нет */
    domain?: string;
    /** Ключ установки приложения — один и тот же до переустановки */
    application_token?: string;
    member_id?: string;
    /** Выданные права (APPLICATION_SCOPE / auth.scope) */
    scope?: string;
    lang?: string;
    /**
     * Вид приложения (поле `status` Битрикса, в событии — `auth.status`):
     * {@link BITRIX_LOCAL_APP_STATUS} — локальное, F/D/T/P/S — из Маркета.
     */
    app_status?: string;
}

interface BitrixInstallAuthPayload {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    application_token?: string;
    domain?: string;
    member_id?: string;
    scope?: string;
    status?: string;
}

function getStringValue(
    source: BitrixInstallRequestSource,
    key: string,
): string | undefined {
    const value = source?.[key];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function pick(
    body: BitrixInstallRequestSource,
    query: BitrixInstallRequestSource,
    key: string,
): string | undefined {
    return getStringValue(body, key) ?? getStringValue(query, key);
}

function pickDomain(
    body: BitrixInstallRequestSource,
    query: BitrixInstallRequestSource,
): string | undefined {
    return portalHost(pick(body, query, 'DOMAIN')) ?? undefined;
}

export function parseExpiresIn(value?: string | number): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === 'string') {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
}

const EVENT_AUTH_KEYS = [
    'access_token',
    'refresh_token',
    'expires_in',
    'application_token',
    'domain',
    'member_id',
    'scope',
    'status',
] as const satisfies readonly (keyof BitrixInstallAuthPayload)[];

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

/**
 * Поле `auth` события ONAPPINSTALL. Форма зависит от разбора тела:
 *  - вложенный объект — обычный случай (Битрикс шлёт `auth[access_token]=…`);
 *  - плоские ключи `auth[access_token]` — если вложенность не разобрали;
 *  - JSON-строка — так событие пересылают прокси и ручные повторы.
 */
function parseEventAuth(
    source: BitrixInstallRequestSource,
): BitrixInstallAuthPayload {
    const raw =
        typeof source?.auth === 'string' ? parseJson(source.auth) : null;
    const nested = raw ?? source?.auth;
    const auth = isRecord(nested)
        ? nested
        : Object.fromEntries(
              EVENT_AUTH_KEYS.map(key => [key, source?.[`auth[${key}]`]]),
          );
    return {
        access_token: getStringValue(auth, 'access_token'),
        refresh_token: getStringValue(auth, 'refresh_token'),
        expires_in: parseExpiresIn(
            typeof auth.expires_in === 'number'
                ? auth.expires_in
                : getStringValue(auth, 'expires_in'),
        ),
        application_token: getStringValue(auth, 'application_token'),
        domain: portalHost(getStringValue(auth, 'domain')) ?? undefined,
        member_id: getStringValue(auth, 'member_id'),
        scope: getStringValue(auth, 'scope'),
        status: getStringValue(auth, 'status'),
    };
}

function parseJson(raw: string): unknown {
    try {
        return JSON.parse(raw) as unknown;
    } catch {
        return null;
    }
}

/**
 * Нормализует body+query запроса установки от Битрикса в единый payload.
 *
 * Приоритеты источников:
 *  - в канале EVENT поля из `auth` (application_token, member_id, domain)
 *    приоритетнее верхнеуровневых полей;
 *  - application_token: `APPLICATION_TOKEN` (body iframe-канала, живой лог
 *    2026-07-14) / `auth.application_token` (событие). `APP_SID` вместо него
 *    не берём: это ID сеанса, он новый при каждом открытии, и сохранённый
 *    ключ приложения с ним никогда бы не совпал;
 *  - `APPLICATION_SCOPE` (iframe) / `auth.scope` (событие) → scope.
 */
export function parseInstallParams(
    body: BitrixInstallRequestSource,
    query: BitrixInstallRequestSource,
): BitrixInstallTokenPayload {
    const event = pick(body, query, 'event');
    const placement = pick(body, query, 'PLACEMENT');
    const domain = pickDomain(body, query);
    const applicationToken = pick(body, query, 'APPLICATION_TOKEN');
    const scope = pick(body, query, 'APPLICATION_SCOPE');
    const memberId = pick(body, query, 'member_id');
    const lang = pick(body, query, 'LANG');

    if (event === 'ONAPPINSTALL') {
        const auth = parseEventAuth(body?.event ? body : query);
        return {
            channel: InstallChannel.EVENT,
            access_token: auth.access_token,
            refresh_token: auth.refresh_token,
            expires_in: auth.expires_in,
            domain: auth.domain ?? domain,
            application_token: auth.application_token ?? applicationToken,
            member_id: auth.member_id ?? memberId,
            scope: auth.scope ?? scope,
            lang,
            app_status: auth.status,
        };
    }

    if (placement === 'DEFAULT') {
        return {
            channel: InstallChannel.PLACEMENT,
            access_token: pick(body, query, 'AUTH_ID'),
            refresh_token: pick(body, query, 'REFRESH_ID'),
            expires_in: parseExpiresIn(pick(body, query, 'AUTH_EXPIRES')),
            domain,
            application_token: applicationToken,
            member_id: memberId,
            scope,
            lang,
            app_status: pick(body, query, 'status'),
        };
    }

    return { channel: InstallChannel.UNKNOWN, domain, member_id: memberId };
}

export interface BitrixOpenPayload extends BitrixInstallTokenPayload {
    /** Код места встройки из POST (DEFAULT для основного приложения) */
    placement?: string;
    /** Контекст встройки (PLACEMENT_OPTIONS, JSON-строка) */
    placementOptions?: string;
}

/** Запрос, в котором названы портал и токен: его можно проверять. */
export type PortalRequest = BitrixOpenPayload &
    Required<Pick<BitrixOpenPayload, 'domain' | 'member_id' | 'access_token'>>;

export function hasPortalContext(
    payload: BitrixOpenPayload,
): payload is PortalRequest {
    return Boolean(payload.domain && payload.member_id && payload.access_token);
}

/** Поле `status` запроса у локального приложения. */
export const BITRIX_LOCAL_APP_STATUS = 'L';

/**
 * Разбор параметров ОТКРЫТИЯ приложения/плейсмента (каждый запуск iframe).
 *
 * В отличие от установки, PLACEMENT здесь может быть любым (DEFAULT для
 * основного приложения, CRM_DEAL_DETAIL_TAB и т.п. для виджетов) — токены
 * AUTH_ID/REFRESH_ID приходят при каждом открытии и подлежат сохранению
 * (бесплатное обновление пары без oauth-сервера).
 */
export function parseOpenParams(
    body: BitrixInstallRequestSource,
    query: BitrixInstallRequestSource,
): BitrixOpenPayload {
    return {
        channel: InstallChannel.OPEN,
        access_token: pick(body, query, 'AUTH_ID'),
        refresh_token: pick(body, query, 'REFRESH_ID'),
        expires_in: parseExpiresIn(pick(body, query, 'AUTH_EXPIRES')),
        domain: pickDomain(body, query),
        application_token: pick(body, query, 'APPLICATION_TOKEN'),
        member_id: pick(body, query, 'member_id'),
        scope: pick(body, query, 'APPLICATION_SCOPE'),
        lang: pick(body, query, 'LANG'),
        placement: pick(body, query, 'PLACEMENT'),
        placementOptions: pick(body, query, 'PLACEMENT_OPTIONS'),
        app_status: pick(body, query, 'status'),
    };
}

/** Достаточно ли данных в payload, чтобы сохранить установку. */
export function isInstallable(payload: BitrixInstallTokenPayload): boolean {
    return Boolean(
        payload.access_token && payload.refresh_token && payload.domain,
    );
}

/** ISO-дата истечения access_token (по умолчанию 3600 секунд). */
export function getExpiresAtIso(expiresIn?: number, now: number = Date.now()) {
    return new Date(now + (expiresIn ?? 3600) * 1000).toISOString();
}
