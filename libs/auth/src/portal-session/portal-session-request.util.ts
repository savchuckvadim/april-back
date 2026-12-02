import { Request } from 'express';
import {
    normalizePortalDomain,
    PORTAL_SESSION_LOG_DOMAIN_MAX_LENGTH,
    PORTAL_SESSION_LOG_ID_MAX_LENGTH,
    PORTAL_SESSION_LOG_INVALID_VALUE,
} from './portal-session.const';

/**
 * Разбор тела запроса и строки журнала для PortalSessionGuard: guard
 * сверяет поля тела с ключом сессии и пишет нарушения в журнал, а тело
 * приходит от клиента — ему нельзя верить ни по типу, ни по содержимому.
 */

/** Сверяемое поле тела: нет, текст (число — строкой) или не строка и не число. */
export type PortalSessionBodyField =
    | { kind: 'absent' }
    | { kind: 'text'; value: string }
    | { kind: 'invalid' };

const DIGITS_ID_PATTERN = new RegExp(
    `^\\d{1,${PORTAL_SESSION_LOG_ID_MAX_LENGTH}}$`,
);

/** Переводы строк (в том числе юникодные) — чтобы не подделать строку журнала. */
const LINE_BREAKS = new RegExp(
    `[\\r\\n${String.fromCharCode(0x2028, 0x2029)}]+`,
    'g',
);

export function bodyOf(request: Request): Record<string, unknown> {
    const body: unknown = request.body;
    return body && typeof body === 'object'
        ? (body as Record<string, unknown>)
        : {};
}

/**
 * Поле тела. Нет ключа, undefined и null — «нет поля», как у
 * `@IsOptional()` в DTO. Объект, массив, boolean — `invalid`: guard
 * считает такое поле несовпадением, а не отсутствием, иначе сверку
 * можно обойти, прислав `{ requesterUserId: ['447'] }`.
 */
export function bodyField(
    body: Record<string, unknown>,
    key: string,
): PortalSessionBodyField {
    const value = body[key];
    if (value === undefined || value === null) return { kind: 'absent' };
    if (typeof value === 'string') return { kind: 'text', value };
    if (typeof value === 'number')
        return { kind: 'text', value: String(value) };
    return { kind: 'invalid' };
}

/** Bitrix-id из тела: только цифры, не длиннее 32 знаков. */
export function isDigitsId(value: string): boolean {
    return DIGITS_ID_PATTERN.test(value);
}

/** requesterUserId для журнала: как есть, только если это цифры. */
export function logId(value: string): string {
    return isDigitsId(value) ? value : PORTAL_SESSION_LOG_INVALID_VALUE;
}

/**
 * Домен из тела для журнала: только имя хоста. Длиннее 253 знаков имени
 * хоста не бывает — такое значение регуляркой не разбираем.
 */
export function logDomain(value: string): string {
    if (value.length > PORTAL_SESSION_LOG_DOMAIN_MAX_LENGTH) {
        return PORTAL_SESSION_LOG_INVALID_VALUE;
    }
    return normalizePortalDomain(value) ?? PORTAL_SESSION_LOG_INVALID_VALUE;
}

/** «METHOD url» запроса для строк журнала. */
export function routeOf(request: Request): string {
    return `${request.method} ${request.originalUrl ?? request.url}`;
}

export function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** Строка журнала без переводов строк. */
export function oneLine(text: string): string {
    return text.replace(LINE_BREAKS, ' ');
}
