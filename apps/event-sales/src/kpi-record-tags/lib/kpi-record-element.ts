import type {
    IField,
    IPBXList,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PBX_SALES_KPI_LIST_FIELD_CODES } from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list-field.type';
import {
    firstListScalar,
    normalizeListValues,
} from '../../shared/kpi-list-flow/lib/kpi-list-value.util';
import type { KpiRecordKind } from './kpi-record-tags-merge';

/** Сырой элемент `lists.element.get` (без select — все свойства). */
export type KpiListElement = Record<string, unknown>;

/** Что нужно от слепка портала для разбора записи. */
export type KpiRecordPortal = Pick<PortalModel, 'getIdByCodeFieldList'>;

/** Разобранная запись KPI / «ОП История». */
export interface KpiRecordFacts extends KpiRecordKind {
    readonly elementId: number;
    readonly code: string | null;
    readonly responsibleId: number | null;
    /** «Дата события» — как её хранит список (время портала). */
    readonly eventDate: string | null;
    /** Привязки CRM (`CO_1`, `D_2`, `L_3`…). */
    readonly crm: readonly string[];
    /** Коды признаков (поле «Признаки события»). */
    readonly tags: readonly string[];
    /** DATE_CREATE — создание записи (время сервера Битрикса). */
    readonly createdAt: string | null;
}

const fieldOf = (
    portal: KpiRecordPortal,
    list: IPBXList,
    code: string,
): IField | undefined => portal.getIdByCodeFieldList(list, code);

/** Значение свойства по ключу записи (bitrixCamelId, иначе bitrixId). */
const valueOf = (
    element: KpiListElement,
    field: IField | undefined,
): unknown =>
    field
        ? (element[field.bitrixCamelId] ?? element[field.bitrixId])
        : undefined;

const stringsOf = (raw: unknown): string[] =>
    normalizeListValues(raw)
        .filter(
            (value): value is string | number =>
                typeof value === 'string' || typeof value === 'number',
        )
        .map(value => String(value).trim())
        .filter(Boolean);

const positiveInt = (raw: unknown): number | null => {
    const value = Number(firstListScalar(raw));
    return Number.isInteger(value) && value > 0 ? value : null;
};

/**
 * Код пункта выпадающего поля по значению записи (bitrixId пункта): код
 * слепка без префикса списка (`sales_kpi_done` → `done`); нет — null.
 */
function itemCodeOf(
    list: IPBXList,
    field: IField | undefined,
    raw: unknown,
): string | null {
    const id = firstListScalar(raw);
    if (!field || id === null) return null;
    const item = (field.items ?? field.bitrixfielditems ?? []).find(
        candidate => String(candidate.bitrixId) === id,
    );
    if (!item?.code) return null;
    const prefix = `${list.group}_${list.type}_`;
    return item.code.startsWith(prefix)
        ? item.code.slice(prefix.length)
        : item.code;
}

/** Запись списка → факты для прав, применимости и пары. */
export function readRecordFacts(
    portal: KpiRecordPortal,
    list: IPBXList,
    element: KpiListElement,
): KpiRecordFacts {
    const field = (code: string) => fieldOf(portal, list, code);
    const codes = PBX_SALES_KPI_LIST_FIELD_CODES;
    return {
        elementId: positiveInt(element['ID']) ?? 0,
        code: firstListScalar(element['CODE']),
        eventType: itemCodeOf(
            list,
            field(codes.event_type),
            valueOf(element, field(codes.event_type)),
        ),
        eventAction: itemCodeOf(
            list,
            field(codes.event_action),
            valueOf(element, field(codes.event_action)),
        ),
        responsibleId: positiveInt(valueOf(element, field(codes.responsible))),
        eventDate: firstListScalar(valueOf(element, field(codes.event_date))),
        crm: stringsOf(valueOf(element, field(codes.crm))),
        tags: stringsOf(valueOf(element, field(codes.tags))),
        createdAt: firstListScalar(element['DATE_CREATE']),
    };
}

/** Ключ поля «Признаки события» в записи списка; нет поля — null. */
export function recordTagsKey(
    portal: KpiRecordPortal,
    list: IPBXList,
): string | null {
    const field = fieldOf(portal, list, PBX_SALES_KPI_LIST_FIELD_CODES.tags);
    return field?.bitrixCamelId ? String(field.bitrixCamelId) : null;
}

/**
 * FIELDS для `lists.element.update`, который ПЕРЕЗАПИСЫВАЕТ элемент
 * (непереданное стирается): NAME + ВСЕ PROPERTY_* как есть (форма
 * `{valueId: value}` → массив значений) + новые признаки. Пустые признаки —
 * ключ не передаётся, Битрикс поле очистит.
 */
export function buildRecordFields(
    element: KpiListElement,
    tagsKey: string,
    tags: readonly string[],
): Record<string, unknown> {
    const fields: Record<string, unknown> = {
        // NAME обязателен: без него lists.element.update отклоняется.
        NAME: element['NAME'] ?? '',
    };
    for (const [key, value] of Object.entries(element)) {
        if (!key.startsWith('PROPERTY_') || key === tagsKey) continue;
        fields[key] = normalizeListValues(value);
    }
    if (tags.length) fields[tagsKey] = [...tags];
    return fields;
}

/** Префиксы кодов строк отчёта Nest: `kpi_…` и `history_…` с общим хвостом. */
const ROW_CODE_PREFIX = { kpi: 'kpi_', history: 'history_' } as const;
/** Финал (продажа / отказ / не ЦА) — один код в обоих списках. */
const FINAL_CODE_PREFIX = 'final_';

/**
 * Код пары записи в другом списке: `history_X` ↔ `kpi_X`, финал — тот же
 * код. Другой формат (старые строки PHP, документы) — null: пары по коду нет.
 */
export function pairCodeOf(
    code: string | null,
    toList: keyof typeof ROW_CODE_PREFIX,
): string | null {
    if (!code) return null;
    if (code.startsWith(FINAL_CODE_PREFIX)) return code;
    const from =
        toList === 'kpi' ? ROW_CODE_PREFIX.history : ROW_CODE_PREFIX.kpi;
    return code.startsWith(from)
        ? `${ROW_CODE_PREFIX[toList]}${code.slice(from.length)}`
        : null;
}
