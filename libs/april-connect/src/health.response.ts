import type { AprilConnectReadyCheck } from './health.types';

/**
 * Терпимый разбор тел /api/health и /api/ready: форма известна только со
 * слов разработчика сервера (health.types.ts). Мусор не роняет разбор:
 * незнакомые поля пропускаются, чего нет — null или пустой список.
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

/** Строка без пробелов по краям, не длиннее max; пустая — null. */
export function clipText(value: unknown, max = HEALTH_TEXT_MAX): string | null {
    const text =
        typeof value === 'string'
            ? value.trim()
            : typeof value === 'number' && Number.isFinite(value)
              ? String(value)
              : '';
    if (text === '') return null;
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function firstText(
    source: JsonObject,
    fields: readonly string[],
    max: number,
): string | null {
    for (const field of fields) {
        const text = clipText(source[field], max);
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
export function parseHealthBody(data: unknown): {
    version: string | null;
    serverTime: string | null;
} {
    if (!isObject(data)) return { version: null, serverTime: null };
    return {
        version: clipText(data.version, SHORT_TEXT_MAX),
        serverTime: firstText(
            data,
            ['time', 'server_time', 'timestamp'],
            SHORT_TEXT_MAX,
        ),
    };
}

/** Запись словаря checks: значение — флаг, статус строкой или объект проверки. */
function fromEntry(
    name: string,
    value: unknown,
): AprilConnectReadyCheck | null {
    const title = clipText(name, SHORT_TEXT_MAX);
    if (title === null) return null;
    if (typeof value === 'boolean') {
        return { name: title, ok: value, detail: null };
    }
    if (typeof value === 'string') {
        const ok = OK_WORDS.test(value.trim());
        return { name: title, ok, detail: ok ? null : clipText(value) };
    }
    return isObject(value) ? fromObject(title, value) : null;
}

/** Элемент списка checks: имя и флаг внутри объекта. */
function fromItem(item: unknown): AprilConnectReadyCheck | null {
    if (!isObject(item)) return null;
    const name = firstText(item, NAME_FIELDS, SHORT_TEXT_MAX);
    return name === null ? null : fromObject(name, item);
}

function fromObject(
    name: string,
    source: JsonObject,
): AprilConnectReadyCheck | null {
    const ok = readOk(source);
    if (ok === null) return null;
    return {
        name,
        ok,
        detail: firstText(source, DETAIL_FIELDS, HEALTH_TEXT_MAX),
    };
}

/**
 * Проверки из тела /api/ready. checks — словарь или список; если поля
 * checks нет, ищем проверки на верхнем уровне (объекты с флагом ok или
 * статусом). Запись без имени или без понятного флага пропускается.
 */
export function parseReadyChecks(data: unknown): AprilConnectReadyCheck[] {
    if (!isObject(data)) return [];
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
