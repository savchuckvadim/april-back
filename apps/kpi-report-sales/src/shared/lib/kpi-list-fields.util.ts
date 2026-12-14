/**
 * Резолв полей и пунктов списка «ОП KPI» (sales_kpi) из слепка портала —
 * общие помощники дайджеста и хранилища показателей по дням.
 *
 * Канон фильтров (выверен по kpi-report и SalesListReaderService):
 *  - ключ фильтра/select свойства — bitrixCamelId (PROPERTY_123);
 *  - значения выпадающих списков хранятся и фильтруются по bitrixId ПУНКТА;
 *  - в ответе lists.element.get значения лежат под bitrixCamelId (иногда под
 *    bitrixId) — читаем по обоим ключам.
 *
 * Коды пунктов приводятся к коду без префикса списка (sales_kpi_xo → xo):
 * отчёт сравнивает сырые коды пунктов с EnumSalesKpiEventType, а на портале
 * они и так без префикса — после stripPrefix коды совпадают с отчётными.
 */
import type {
    IField,
    IFieldItem,
    IPBXList,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { EnumSalesKpiFieldCode } from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list.enum';
import type { ListElementField } from './list-element-value.util';

/** Поле списка: короткий код, ключ фильтра и ключи значения в ответе. */
export interface KpiListField extends ListElementField {
    /** Короткий код без префикса списка (event_type, plan_date…). */
    shortCode: string;
    /** Ключ фильтра и select — PROPERTY_N. */
    filterKey: string;
    /** Ключи, под которыми значение может лежать в ответе. */
    valueKeys: string[];
}

/** Пункт выпадающего списка: код без префикса, название, bitrixId пункта. */
export interface KpiListEnumItem {
    code: string;
    name: string;
    bitrixId: string;
}

const listPrefix = (list: IPBXList): string => `${list.group}_${list.type}_`;

/** Код без префикса списка (sales_kpi_presentation → presentation). */
export function stripPrefix(list: IPBXList, code: string): string {
    const prefix = listPrefix(list);
    return code.startsWith(prefix) ? code.slice(prefix.length) : code;
}

/** Поле слепка → короткий код, ключ фильтра и ключи значения. */
export function toField(list: IPBXList, field: IField): KpiListField {
    const camel = String(field.bitrixCamelId ?? '').trim();
    const raw = String(field.bitrixId ?? '').trim();
    const valueKeys = [...new Set([camel, raw].filter(Boolean))];
    return {
        shortCode: stripPrefix(list, String(field.code)),
        filterKey: camel || raw,
        valueKeys,
    };
}

/** Поле списка по полному коду из реестра; нет — undefined. */
export function findField(
    list: IPBXList,
    code: EnumSalesKpiFieldCode,
): IField | undefined {
    const wanted: string = code;
    return list.bitrixfields?.find(field => String(field.code) === wanted);
}

/** Поле есть в слепке и у него есть ключ (camel или сырой id). */
export function hasFieldKey(field: IField | undefined): field is IField {
    return !!field && !!(field.bitrixCamelId || field.bitrixId);
}

/** Пункты выпадающего поля: коды без префикса, только с bitrixId. */
export function toItems(
    list: IPBXList,
    field: IField | undefined,
): KpiListEnumItem[] {
    const items: IFieldItem[] = field?.items ?? field?.bitrixfielditems ?? [];
    return items
        .filter(item => item.bitrixId !== undefined && item.bitrixId !== null)
        .map(item => ({
            code: stripPrefix(list, String(item.code ?? '')),
            name: String(item.name || item.title || item.code || ''),
            bitrixId: String(item.bitrixId),
        }));
}

/** bitrixId пункта → пункт (резолв значений записи). */
export const byValue = (
    items: readonly KpiListEnumItem[],
): Map<string, KpiListEnumItem> =>
    new Map(items.map(item => [item.bitrixId, item]));
