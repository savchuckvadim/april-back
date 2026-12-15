/**
 * Значения свойств элемента `lists.element.get`: Битрикс отдаёт их объектами
 * `{ valueId: value }` либо массивами — скаляры вынимаются как в
 * SalesListReaderService. Общее для дайджеста и «К исполнению» KPI-отчёта.
 */

/** Сырое значение свойства → скаляры ({id: value}-объекты и массивы — в значения). */
export function scalarsOf(raw: unknown): string[] {
    if (raw == null) return [];
    if (Array.isArray(raw)) return raw.flatMap(entry => scalarsOf(entry));
    if (typeof raw === 'object') return scalarsOf(Object.values(raw));
    if (
        typeof raw !== 'string' &&
        typeof raw !== 'number' &&
        typeof raw !== 'boolean'
    ) {
        return [];
    }
    const text = String(raw).trim();
    return text ? [text] : [];
}

export const firstScalar = (raw: unknown): string | null =>
    scalarsOf(raw)[0] ?? null;

/** Поле списка в ответе и фильтре: ключ фильтра и ключи, под которыми лежит значение. */
export interface ListElementField {
    /** Ключ фильтра и select — PROPERTY_N. */
    filterKey: string;
    /** Ключи, под которыми значение может лежать в ответе (camel и сырой id). */
    valueKeys: readonly string[];
}

/** Значение свойства из элемента по любому из известных ключей поля. */
export function listElementValue(
    row: Readonly<Record<string, unknown>>,
    field: ListElementField | undefined,
): unknown {
    if (!field) return undefined;
    for (const key of field.valueKeys) {
        if (row[key] !== undefined) return row[key];
    }
    return undefined;
}

const LEGACY_DT_RE =
    /^(\d{2})\.(\d{2})\.(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const ISO_DT_RE =
    /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/;

/**
 * `DD.MM.YYYY HH:mm:ss` | `DD.MM.YYYY` | ISO (с зоной или без) →
 * `YYYY-MM-DD HH:mm:ss` (без времени → 00:00:00). Невалидно → null.
 * Время — локальное время портала как есть, без пересчёта зон.
 */
export function normalizeBitrixDateTime(
    value: string | null | undefined,
): string | null {
    const text = String(value ?? '').trim();
    if (!text) return null;
    const legacy = LEGACY_DT_RE.exec(text);
    if (legacy) {
        const [, dd, mm, yyyy, hh = '00', mi = '00', ss = '00'] = legacy;
        return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
    }
    const iso = ISO_DT_RE.exec(text);
    if (iso) {
        const [, yyyy, mm, dd, hh = '00', mi = '00', ss = '00'] = iso;
        return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
    }
    return null;
}

const COMPANY_REF_RE = /^CO_(\d+)$/;

/**
 * id компании записи: поле «Компания» (число, в т. ч. с префиксом), иначе
 * первая привязка `CO_N` поля CRM; нет — null.
 */
export function resolveCompanyId(
    companyRaw: unknown,
    crmRefs: readonly string[],
): number | null {
    const direct = firstScalar(companyRaw);
    if (direct) {
        const digits = Number(direct.replace(/\D/g, ''));
        if (Number.isFinite(digits) && digits > 0) return digits;
    }
    for (const ref of crmRefs) {
        const match = COMPANY_REF_RE.exec(ref);
        if (match) return Number(match[1]);
    }
    return null;
}
