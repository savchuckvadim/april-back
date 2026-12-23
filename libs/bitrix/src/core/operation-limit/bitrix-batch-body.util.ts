/**
 * Разбор тела ответа `batch` и его команд — то, что нужно лимиту времени
 * метода: ошибки команд (`result.result_error`) и время команд
 * (`result.result_time`). Чистые функции, без значений полей команд.
 */

/** Метод пачки Битрикса. */
export const BITRIX_BATCH_METHOD = 'batch';

/** `result` ответа пачки: поля, нужные лимиту времени. */
export interface BitrixBatchBody {
    /** Ошибки команд по ключам; у удачной пачки — пустой массив. */
    result_error?: Record<string, unknown> | unknown[];
    /** Время команд по ключам: `operating`, `operating_reset_at` … */
    result_time?: Record<string, unknown> | unknown[];
}

/** `result` ответа пачки; не пачка или нет тела — null. */
export const batchResultOf = (
    method: string,
    body: unknown,
): BitrixBatchBody | null => {
    if (method !== BITRIX_BATCH_METHOD) return null;
    if (typeof body !== 'object' || body === null) return null;
    const result = (body as { result?: unknown }).result;
    return typeof result === 'object' && result !== null
        ? (result as BitrixBatchBody)
        : null;
};

/** Поля пачки по ключам команд; массив (пусто) или не объект — пусто. */
export const batchEntries = (
    field: Record<string, unknown> | unknown[] | undefined,
): [string, unknown][] =>
    field && typeof field === 'object' && !Array.isArray(field)
        ? Object.entries(field)
        : [];

/**
 * Ключ команды → её метод: `cmd[key] = 'crm.item.list?…'`. Команды не
 * строкой (другой вид пачки) пропускаются.
 */
export const batchCommandMethods = (data: unknown): Map<string, string> => {
    const methods = new Map<string, string>();
    if (typeof data !== 'object' || data === null) return methods;
    const cmd = (data as { cmd?: unknown }).cmd;
    if (typeof cmd !== 'object' || cmd === null) return methods;
    for (const [key, command] of Object.entries(
        cmd as Record<string, unknown>,
    )) {
        if (typeof command !== 'string') continue;
        const separator = command.indexOf('?');
        const method = (
            separator === -1 ? command : command.slice(0, separator)
        ).trim();
        if (method) methods.set(key, method);
    }
    return methods;
};
