/**
 * Поле основной сделки «ОП Источник продажи» (`op_sale_source`) — ОДНА
 * строка с кодами источников через «,» (поле одиночное: множественность у
 * установленного поля Битрикса не меняется, а пустая строка надёжно
 * очищает его). Формат пишет event-sales (отчёт о продаже, «Изменить
 * признаки»), читают «Финансы → Продажи» (kpi-report-sales) — правило
 * одно, здесь.
 */

/** Разделитель кодов в поле; в коде признака запятой не бывает. */
export const SALE_SOURCE_FIELD_SEPARATOR = ',' as const;

/** Коды → значение поля: без пробелов и повторов; пусто — '' (очистка). */
export function formatSaleSourceField(codes: readonly string[]): string {
    const clean = codes.map(code => code.trim()).filter(Boolean);
    return [...new Set(clean)].join(SALE_SOURCE_FIELD_SEPARATOR);
}

/**
 * Значение поля → коды в порядке записи, без пустых и повторов. Битрикс
 * может отдать и массив (поле, заведённое руками множественным) — тоже
 * разбирается.
 */
export function parseSaleSourceField(raw: unknown): string[] {
    const parts: string[] = [];
    const take = (value: unknown): void => {
        if (Array.isArray(value)) {
            value.forEach(take);
            return;
        }
        if (typeof value !== 'string' && typeof value !== 'number') return;
        parts.push(...String(value).split(SALE_SOURCE_FIELD_SEPARATOR));
    };
    take(raw);
    return [...new Set(parts.map(part => part.trim()).filter(Boolean))];
}

/**
 * Тот же набор источников, порядок не важен: поле сделки записано в
 * порядке каталога своего дня, каталог с тех пор могли переставить.
 */
export function sameSaleSourceSet(
    left: readonly string[],
    right: readonly string[],
): boolean {
    const a = new Set(parseSaleSourceField([...left]));
    const b = new Set(parseSaleSourceField([...right]));
    return a.size === b.size && [...a].every(code => b.has(code));
}

/** Пункт фильтра «Финансов» «Не указан» — продажи без источника. */
export const SALE_SOURCE_FILTER_NONE = '__none__' as const;

/**
 * Правило фильтра «Финансы → Продажи» по источникам (фронт держит зеркало):
 * ничего не выбрано — все продажи; иначе продажа подходит, если среди её
 * источников есть любой выбранный, а «Не указан» берёт продажи без
 * источника. Продажа с несколькими источниками входит в каждый из них.
 */
export function matchesSaleSourceFilter(
    dealCodes: readonly string[],
    selected: readonly string[],
): boolean {
    if (!selected.length) return true;
    if (!dealCodes.length) return selected.includes(SALE_SOURCE_FILTER_NONE);
    return dealCodes.some(code => selected.includes(code));
}
