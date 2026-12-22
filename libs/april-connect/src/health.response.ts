import { NO_REDACTION, type SecretRedactor } from './april-connect-redact';
import type { AprilConnectReadyCheck } from './health.types';

/**
 * Терпимый разбор тел /api/health и /api/ready: форма известна только со
 * слов разработчика сервера (health.types.ts). Мусор не роняет разбор:
 * незнакомые поля пропускаются, чего нет — null или пустой список. Ключ
 * вычищается из каждого текста до обреза (redact).
 */

/** Пояснения и ошибки обрезаются до этой длины. */
export const HEALTH_TEXT_MAX = 200;
/** Короткие поля: имя проверки, версия, время. */
const SHORT_TEXT_MAX = 64;
/** Больше проверок из одного ответа не берём: защита от огромного мусора. */
const CHECKS_MAX = 20;
/** Статус проверки строкой, который значит «в порядке». */
const OK_WORDS = /^(ok|pass|passed|up|healthy|true)$/i;
const DETAIL_FIELDS = ['detail', 'error', 'message', 'reason'] as const;
const NAME_FIELDS = ['name', 'check', 'id', 'key', 'title'] as const;

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Строка без пробелов по краям и без ключа, не длиннее max; пустая — null.
 * Ключ вычищается из сырого текста, обрез — после.
 */
export function clipText(
    value: unknown,
    max = HEALTH_TEXT_MAX,
    redact: SecretRedactor = NO_REDACTION,
): string | null {
    const raw =
        typeof value === 'string'
            ? value
            : typeof value === 'number' && Number.isFinite(value)
              ? String(value)
              : '';
    const text = redact(raw).trim();
    if (text === '') return null;
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function firstText(
    source: JsonObject,
    fields: readonly string[],
    max: number,
    redact: SecretRedactor,
): string | null {
    for (const field of fields) {
        const text = clipText(source[field], max, redact);
        if (text !== null) return text;
    }
    return null;
}

/** Флаг проверки: ok (boolean) или статус строкой; не понять — null. */
function readOk(source: JsonObject): boolean | null {
    if (typeof source.ok === 'boolean') return source.ok;
    if (typeof source.status === 'string') {
        return OK_WORDS.test(source.status.trim());
    }
    return null;
}

/** Версия и время сервера из тела /api/health. */
export function parseHealthBody(
    data: unknown,
    redact: SecretRedactor = NO_REDACTION,
): {
    version: string | null;
    serverTime: string | null;
} {
    if (!isObject(data)) return { version: null, serverTime: null };
    return {
        version: clipText(data.version, SHORT_TEXT_MAX, redact),
        serverTime: firstText(
            data,
            ['time', 'server_time', 'timestamp'],
            SHORT_TEXT_MAX,
            redact,
        ),
    };
}

/**
 * Проверки из тела /api/ready. checks — словарь или список; если поля
 * checks нет, ищем проверки на верхнем уровне (объекты с флагом ok или
 * статусом). Запись без имени или без понятного флага пропускается.
 */
export function parseReadyChecks(
    data: unknown,
    redact: SecretRedactor = NO_REDACTION,
): AprilConnectReadyCheck[] {
    if (!isObject(data)) return [];

    const fromObject = (
        name: string,
        source: JsonObject,
    ): AprilConnectReadyCheck | null => {
        const ok = readOk(source);
        if (ok === null) return null;
        return {
            name,
            ok,
            detail: firstText(source, DETAIL_FIELDS, HEALTH_TEXT_MAX, redact),
        };
    };

    /** Запись словаря: значение — флаг, статус строкой или объект проверки. */
    const fromEntry = (
        name: string,
        value: unknown,
    ): AprilConnectReadyCheck | null => {
        const title = clipText(name, SHORT_TEXT_MAX, redact);
        if (title === null) return null;
        if (typeof value === 'boolean') {
            return { name: title, ok: value, detail: null };
        }
        if (typeof value === 'string') {
            const ok = OK_WORDS.test(value.trim());
            return {
                name: title,
                ok,
                detail: ok ? null : clipText(value, HEALTH_TEXT_MAX, redact),
            };
        }
        return isObject(value) ? fromObject(title, value) : null;
    };

    /** Элемент списка: имя и флаг внутри объекта. */
    const fromItem = (item: unknown): AprilConnectReadyCheck | null => {
        if (!isObject(item)) return null;
        const name = firstText(item, NAME_FIELDS, SHORT_TEXT_MAX, redact);
        return name === null ? null : fromObject(name, item);
    };

    const source = data.checks;
    let checks: Array<AprilConnectReadyCheck | null>;
    if (Array.isArray(source)) {
        const items: unknown[] = source;
        checks = items.map(fromItem);
    } else if (isObject(source)) {
        checks = Object.entries(source).map(([name, value]) =>
            fromEntry(name, value),
        );
    } else {
        checks = Object.entries(data).map(([name, value]) =>
            isObject(value) ? fromEntry(name, value) : null,
        );
    }
    return checks
        .filter((check): check is AprilConnectReadyCheck => check !== null)
        .slice(0, CHECKS_MAX);
}
