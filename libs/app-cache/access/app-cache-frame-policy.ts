import type { AuthJwtPayload } from '@lib/auth';
import {
    APP_CACHE_FRAME_DATA_MAX_BYTES,
    APP_CACHE_FRAME_FORBIDDEN_FIELDS,
    APP_CACHE_FRAME_KEYS,
    type AppCacheFrameRejection,
} from './app-cache-access.const';

/** Bitrix-id в теле: целое число или строка из цифр. */
const DIGITS_ID_PATTERN = /^\d{1,32}$/;

/** Поле тела строкой; не строка — null. */
const textOf = (value: unknown): string | null =>
    typeof value === 'string' ? value : null;

/**
 * `bxUserId` тела строкой цифр, как `bitrixUserId` в токене. Нет поля,
 * дробь, отрицательное, объект — null: сверку такое значение не проходит.
 */
const bitrixIdOf = (value: unknown): string | null => {
    if (typeof value === 'number') {
        return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
    }
    if (typeof value === 'string' && DIGITS_ID_PATTERN.test(value)) {
        return value;
    }
    return null;
};

/** Поле задано: как у `@IsOptional()`, undefined и null — «нет поля». */
const isPresent = (value: unknown): boolean =>
    value !== undefined && value !== null;

/** Ключи личных настроек пространства; не пространство фрейма — null. */
const frameKeysOf = (app: string | null): readonly string[] | null =>
    app !== null && Object.hasOwn(APP_CACHE_FRAME_KEYS, app)
        ? APP_CACHE_FRAME_KEYS[app]
        : null;

/** Размер `data` сериализованным JSON в байтах UTF-8 (тело пришло JSON-ом). */
const dataBytes = (data: unknown): number =>
    Buffer.byteLength(JSON.stringify(data) ?? '', 'utf8');

/**
 * Сессия портала на ручках фрейма (entry, set, delete): запрос обязан
 * адресовать личную настройку владельца сессии. Тело сырое (guard идёт
 * раньше ValidationPipe), поэтому типы проверяются здесь же.
 *
 * `id`: любой заданный, в том числе пустая строка, — адрес по id, сессии он
 * не положен; null и отсутствие — «нет поля».
 *
 * null — можно; иначе причина отказа (тексты — APP_CACHE_FRAME_REJECTIONS;
 * `dataTooLarge` отвечается 413, остальное — 403).
 */
export function frameAccessRejection(
    session: AuthJwtPayload,
    body: Record<string, unknown>,
): AppCacheFrameRejection | null {
    const { domain: sessionDomain, bitrixUserId: sessionUser } = session;
    if (!sessionDomain || !sessionUser) return 'noSessionOwner';

    if (isPresent(body.id)) return 'byId';

    const keys = frameKeysOf(textOf(body.app));
    if (keys === null) return 'foreignApp';
    const key = textOf(body.key);
    if (key === null || !keys.includes(key)) return 'foreignKey';

    const domain = textOf(body.domain);
    if (
        domain === null ||
        domain.toLowerCase() !== sessionDomain.toLowerCase()
    ) {
        return 'domainMismatch';
    }

    // bxUserId 0 (или нет поля) — портальная запись, общая для всех: не личная
    const user = bitrixIdOf(body.bxUserId);
    if (user === null || user === '0' || user !== sessionUser) {
        return 'userMismatch';
    }

    if (
        APP_CACHE_FRAME_FORBIDDEN_FIELDS.some(field => isPresent(body[field]))
    ) {
        return 'serverFields';
    }
    if (
        isPresent(body.data) &&
        dataBytes(body.data) > APP_CACHE_FRAME_DATA_MAX_BYTES
    ) {
        return 'dataTooLarge';
    }
    return null;
}
