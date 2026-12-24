/**
 * Чистые функции для команды april-connect:contract: выделение нужной части
 * полной схемы сервера оплат и сравнение двух схем. Без сети и файлов.
 */

export type JsonObject = { [key: string]: unknown };

/** Путь API, который нужен клиенту. */
export const PAY_CONTRACT_PATH = '/api/pay/links/batch';
/**
 * Пути проверки здоровья (src/health.client.ts). Берутся, если есть в схеме:
 * сервер может прятать служебные пути из документации, и команда из-за
 * этого падать не должна. Пока их нет в копии, типы ответа ручные
 * (src/health.types.ts).
 */
export const HEALTH_CONTRACT_PATHS = ['/api/health', '/api/ready'] as const;
/** Схема тела вебхука, нужна всегда (даже если вебхук в схеме не описан). */
export const PAY_WEBHOOK_SCHEMA = 'PaymentSucceededWebhookPayload';

const REF_PREFIX = '#/components/schemas/';

const isObject = (value: unknown): value is JsonObject =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Все имена схем, на которые ссылается значение (рекурсивно по вложенности, без транзитивного обхода). */
function collectRefs(value: unknown, into: Set<string>): void {
    if (Array.isArray(value)) {
        value.forEach(item => collectRefs(item, into));
    } else if (isObject(value)) {
        for (const [key, inner] of Object.entries(value)) {
            if (
                key === '$ref' &&
                typeof inner === 'string' &&
                inner.startsWith(REF_PREFIX)
            ) {
                into.add(inner.slice(REF_PREFIX.length));
            } else {
                collectRefs(inner, into);
            }
        }
    }
}

function asObject(value: unknown, what: string): JsonObject {
    if (!isObject(value)) throw new Error(`В схеме нет раздела ${what}`);
    return value;
}

/** Имена схем безопасности, которые упоминаются в security операций. */
function collectSecurityNames(value: unknown, into: Set<string>): void {
    if (Array.isArray(value)) {
        value.forEach(item => collectSecurityNames(item, into));
    } else if (isObject(value)) {
        for (const [key, inner] of Object.entries(value)) {
            if (key === 'security' && Array.isArray(inner)) {
                for (const requirement of inner) {
                    if (isObject(requirement)) {
                        Object.keys(requirement).forEach(name =>
                            into.add(name),
                        );
                    }
                }
            } else {
                collectSecurityNames(inner, into);
            }
        }
    }
}

/**
 * Нужная клиенту часть полной схемы: путь /api/pay/links/batch, пути
 * проверки здоровья /api/health и /api/ready (если описаны), вебхук
 * payment.succeeded (если описан), все схемы, на которые они ссылаются
 * (транзитивно), и PaymentSucceededWebhookPayload. Порядок ключей
 * стабильный: разделы в фиксированном порядке, пути — ссылки на оплату,
 * затем health и ready, имена схем по алфавиту.
 * @throws Error в схеме нет пути ссылок на оплату или схем
 */
export function extractPayContract(full: unknown): JsonObject {
    const root = asObject(full, 'корень');
    const paths = asObject(root.paths, 'paths');
    const path = paths[PAY_CONTRACT_PATH];
    if (!isObject(path)) {
        throw new Error(`В схеме нет пути ${PAY_CONTRACT_PATH}`);
    }
    const picked: JsonObject = { [PAY_CONTRACT_PATH]: path };
    for (const name of HEALTH_CONTRACT_PATHS) {
        if (isObject(paths[name])) picked[name] = paths[name];
    }
    const components = asObject(root.components, 'components');
    const allSchemas = asObject(components.schemas, 'components.schemas');

    const webhooks = isObject(root.webhooks) ? root.webhooks : {};
    const webhook = webhooks['payment.succeeded'];

    const wanted = new Set<string>([PAY_WEBHOOK_SCHEMA]);
    collectRefs(picked, wanted);
    collectRefs(webhook, wanted);
    const queue = [...wanted];
    while (queue.length > 0) {
        const name = queue.pop() as string;
        const schema = allSchemas[name];
        if (schema === undefined) {
            throw new Error(`В схеме нет components.schemas.${name}`);
        }
        const inner = new Set<string>();
        collectRefs(schema, inner);
        for (const ref of inner) {
            if (!wanted.has(ref)) {
                wanted.add(ref);
                queue.push(ref);
            }
        }
    }

    const schemas: JsonObject = {};
    for (const name of [...wanted].sort()) schemas[name] = allSchemas[name];

    const securityNames = new Set<string>();
    collectSecurityNames(picked, securityNames);
    const allSecurity = isObject(components.securitySchemes)
        ? components.securitySchemes
        : {};
    const securitySchemes: JsonObject = {};
    for (const name of [...securityNames].sort()) {
        if (allSecurity[name] !== undefined) {
            securitySchemes[name] = allSecurity[name];
        }
    }

    const result: JsonObject = {
        openapi: root.openapi,
        info: root.info,
        paths: picked,
    };
    if (webhook !== undefined) {
        result.webhooks = { 'payment.succeeded': webhook };
    }
    result.components = { schemas, securitySchemes };
    return result;
}

/** Пути проверки здоровья, которых нет в выделенной части схемы. */
export function missingHealthPaths(contract: JsonObject): string[] {
    const paths = isObject(contract.paths) ? contract.paths : {};
    return HEALTH_CONTRACT_PATHS.filter(name => !isObject(paths[name]));
}

/** Одно отличие: путь в схеме и что было и стало (коротко). */
export interface ContractDiff {
    path: string;
    before: string;
    after: string;
}

const short = (value: unknown): string => {
    if (value === undefined) return '(нет)';
    const text = JSON.stringify(value);
    return text.length > 120 ? `${text.slice(0, 117)}...` : text;
};

/** Отличия двух схем по листьям и массивам (массив сравнивается целиком). */
export function diffContracts(
    before: unknown,
    after: unknown,
    path = '',
): ContractDiff[] {
    if (isObject(before) && isObject(after)) {
        const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
        return [...keys]
            .sort()
            .flatMap(key =>
                diffContracts(
                    before[key],
                    after[key],
                    path ? `${path}.${key}` : key,
                ),
            );
    }
    if (JSON.stringify(before) === JSON.stringify(after)) return [];
    return [{ path, before: short(before), after: short(after) }];
}

/** Сводка отличий для печати: до `limit` строк. */
export function formatDiffSummary(diffs: ContractDiff[], limit = 60): string {
    if (diffs.length === 0) return 'Отличий от прежней копии нет.';
    const lines = diffs
        .slice(0, limit)
        .map(diff => `  ${diff.path}: ${diff.before} -> ${diff.after}`);
    const rest = diffs.length - lines.length;
    if (rest > 0) lines.push(`  ... и ещё ${rest}`);
    return `Отличий: ${diffs.length}\n${lines.join('\n')}`;
}

/** Текст файла схемы: два пробела, перевод строки в конце. */
export const serializeContract = (contract: unknown): string =>
    `${JSON.stringify(contract, null, 2)}\n`;
