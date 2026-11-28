/**
 * Параметр `record` запроса звука: порядковый номер записи разговора из
 * нескольких записей. Номер расшифровки сюда не принимается — только
 * порядковый номер внутри разговора этой ссылки. Чистая функция.
 */

/** Целое число от 1 без знака, пробелов и лишних нулей впереди. */
const RECORD_PATTERN = /^[1-9]\d{0,8}$/;

/**
 * Номер записи из параметра запроса: не передан — undefined (звук записи,
 * чья ссылка); передан, но это не целое от 1 (ноль, минус, дробь, строка,
 * повтор параметра) — null.
 */
export function parseRecordParam(
    raw: string | string[] | undefined,
): number | null | undefined {
    if (raw === undefined) return undefined;
    if (typeof raw !== 'string' || !RECORD_PATTERN.test(raw)) return null;

    return Number(raw);
}
