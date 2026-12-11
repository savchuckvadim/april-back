/**
 * Метка сущностей, созданных импортом базы клиентов April.
 *
 * Пишется в штатные поля Битрикса компании, контакта и реквизита (этап 3):
 * `ORIGINATOR_ID = april-import`, `ORIGIN_ID = <importId>:<строка файла>`.
 * По ней проверка дублей узнаёт «это мы уже загрузили», а откат находит всё
 * созданное загрузкой. Одно место на запись и чтение — разойтись нельзя.
 */
export const APRIL_IMPORT_ORIGIN = {
    /** Значение ORIGINATOR_ID. */
    originatorId: 'april-import',
    /** Разделитель importId и номера строки в ORIGIN_ID. */
    separator: ':',
} as const;

/** Поля Битрикса, в которых живёт метка. */
export const APRIL_IMPORT_ORIGIN_FIELDS = {
    originatorId: 'ORIGINATOR_ID',
    originId: 'ORIGIN_ID',
} as const;

/** ORIGIN_ID строки загрузки. importId не должен содержать разделитель. */
export function buildImportOriginId(
    importId: string,
    rowNumber: number,
): string {
    if (importId.includes(APRIL_IMPORT_ORIGIN.separator)) {
        throw new Error(
            `importId «${importId}» содержит «${APRIL_IMPORT_ORIGIN.separator}»`,
        );
    }
    return `${importId}${APRIL_IMPORT_ORIGIN.separator}${rowNumber}`;
}

/**
 * importId из метки сущности; не наша метка — undefined. ORIGIN_ID без
 * разделителя считается целиком importId: строки могло не быть (реквизит).
 */
export function parseImportOrigin(
    originatorId: unknown,
    originId: unknown,
): string | undefined {
    if (originatorId !== APRIL_IMPORT_ORIGIN.originatorId) return undefined;
    if (typeof originId !== 'string' || !originId.trim()) return undefined;
    const value = originId.trim();
    const at = value.lastIndexOf(APRIL_IMPORT_ORIGIN.separator);
    const importId = at < 0 ? value : value.slice(0, at);
    return importId || undefined;
}
