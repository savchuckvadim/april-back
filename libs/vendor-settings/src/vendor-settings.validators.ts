/**
 * Проверки значений настроек вендора перед сохранением в админке и разбор
 * чисел при чтении. Отдельный файл: ими пользуются и реестр, и файлы групп
 * (Telegram-боты, шлюз модели) — без циклического импорта через реестр.
 */

const HOST_RE = /^\.?[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/** Пусто — нормально (настройка снимается); непустое значение проверяем. */
export const validateUrl = (value: string): string | null => {
    let parsed: URL;
    try {
        parsed = new URL(value);
    } catch {
        return 'Адрес должен начинаться с https:// и быть полным, например https://eu-proxy.april-app.ru/p';
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return 'Адрес должен начинаться с https://';
    }
    return null;
};

/** Хосты, на которых допустим http: только локальная разработка. */
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Адрес сервера, которому уходит секретный ключ: только https; http допустим
 * для localhost / 127.0.0.1 (разработка). Пусто — нормально (настройка
 * снимается). Для остальных ключей остаётся validateUrl.
 */
export const validateHttpsUrl = (value: string): string | null => {
    let parsed: URL;
    try {
        parsed = new URL(value);
    } catch {
        return 'Адрес должен начинаться с https:// и быть полным, например https://april-garant.ru';
    }
    if (parsed.protocol === 'https:') return null;
    if (parsed.protocol === 'http:' && LOCAL_HOSTS.includes(parsed.hostname)) {
        return null;
    }
    return 'Адрес должен начинаться с https:// (http допустим только для localhost и 127.0.0.1): ключ нельзя отправлять по открытому каналу';
};

export const validateHosts = (value: string): string | null => {
    const hosts = value
        .split(',')
        .map(host => host.trim())
        .filter(Boolean);
    if (!hosts.length) {
        return 'Укажите хотя бы один хост, например api.groq.com';
    }
    const bad = hosts.find(host => !HOST_RE.test(host));
    return bad
        ? `«${bad}» не похоже на имя хоста: нужно вроде api.groq.com или .googleapis.com, без https:// и путей`
        : null;
};

/** Целочисленная настройка: допустимый диапазон и значение, когда не задано. */
export interface IntegerSettingRule {
    min: number;
    max: number;
    defaultValue: number;
}

/** Целое без знака; пробелы и «_» между разрядами допустимы («180 000»). */
function parseInteger(value: string): number | null {
    const digits = value.trim().replace(/[\s_]/g, '');
    if (!/^\d+$/.test(digits)) return null;
    const parsed = Number(digits);
    return Number.isSafeInteger(parsed) ? parsed : null;
}

/** 300000 → «300 000»: без Intl, чтобы текст не зависел от ICU сервера. */
const groupDigits = (value: number): string =>
    String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** Проверка для админки: целое число в диапазоне правила. */
export function integerInRange(
    rule: IntegerSettingRule,
): (value: string) => string | null {
    return value => {
        const parsed = parseInteger(value);
        return parsed !== null && parsed >= rule.min && parsed <= rule.max
            ? null
            : `Нужно целое число от ${groupDigits(rule.min)} до ${groupDigits(rule.max)}`;
    };
}

/**
 * Значение целочисленной настройки при чтении. Не число — значение по
 * умолчанию; число вне диапазона — ближайшая граница. Так старое значение
 * env (там проверки не было) не роняет приложение и не превращается в
 * неожиданный дефолт: 600000 у таймаута станет потолком 300000, а не 180000.
 */
export function integerSettingValue(
    raw: string | null | undefined,
    rule: IntegerSettingRule,
): number {
    const parsed = parseInteger(raw ?? '');
    if (parsed === null) return rule.defaultValue;
    return Math.min(rule.max, Math.max(rule.min, parsed));
}

/**
 * Дробная настройка (цена в копейках с долями — 36,6 копейки за минуту
 * Cloud.ru): те же диапазон и значение по умолчанию, до двух знаков после
 * запятой.
 */
export type DecimalSettingRule = IntegerSettingRule;

/** Число без знака, до двух знаков после запятой или точки («36,6»). */
function parseDecimal(value: string): number | null {
    const text = value.trim().replace(/[\s_]/g, '').replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : null;
}

/** 36.6 → «36,6» — как пишут по-русски. */
const decimalText = (value: number): string =>
    groupDigits(Math.trunc(value)) +
    (Number.isInteger(value) ? '' : `,${String(value).split('.')[1] ?? ''}`);

/** Проверка для админки: число в диапазоне правила, до двух знаков после запятой. */
export function decimalInRange(
    rule: DecimalSettingRule,
): (value: string) => string | null {
    return value => {
        const parsed = parseDecimal(value);
        return parsed !== null && parsed >= rule.min && parsed <= rule.max
            ? null
            : `Нужно число от ${decimalText(rule.min)} до ${decimalText(rule.max)}, не больше двух знаков после запятой, например 36,6`;
    };
}

/**
 * Значение дробной настройки при чтении — как у целой: не число —
 * значение по умолчанию, вне диапазона — ближайшая граница.
 */
export function decimalSettingValue(
    raw: string | null | undefined,
    rule: DecimalSettingRule,
): number {
    const parsed = parseDecimal(raw ?? '');
    if (parsed === null) return rule.defaultValue;
    return Math.min(rule.max, Math.max(rule.min, parsed));
}

/** Проверка для админки: одно из допустимых значений. */
export function oneOf(
    values: readonly string[],
): (value: string) => string | null {
    return value =>
        values.includes(value) ? null : `Допустимо: ${values.join(' или ')}`;
}

const MAIL_HOST_RE = /^(localhost|[a-z0-9-]+(\.[a-z0-9-]+)+)$/i;
const EMAIL_ADDRESS_RE = /^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$/;

/** Имя хоста почтового сервера: без схемы, порта, пути и пробелов. */
export const validateMailHost = (value: string): string | null =>
    MAIL_HOST_RE.test(value)
        ? null
        : 'Сервер — только имя, например smtp.yandex.ru: без https://, порта и пробелов';

/** Порт: целое число от 1 до 65535. */
export const validatePort = (value: string): string | null =>
    /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535
        ? null
        : 'Порт — целое число от 1 до 65535';

export const validateEmailAddress = (value: string): string | null =>
    EMAIL_ADDRESS_RE.test(value)
        ? null
        : `«${value}» — не адрес почты, нужно вроде name@example.ru`;
