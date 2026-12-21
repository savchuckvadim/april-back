import { CRM_REF_PREFIX } from '@lib/bitrix/domain/crm/utils/crm-ref-format.util';
import { resolveCrmBindings } from '../../day-store/lib/day-store-crm-refs.util';
import {
    firstScalar,
    listElementValue,
    normalizeBitrixDateTime,
    scalarsOf,
    type ListElementField,
} from '../../shared/lib/list-element-value.util';
import type { ListElementRow } from '../../shared/lib/list-elements-batch.util';
import {
    breakdownRowOf,
    breakdownRowOfValues,
    type ReportBreakdownFields,
    type ReportBreakdownRow,
} from './report-breakdown.util';

/**
 * Записи для колонок автоматических признаков («Взято в работу», «На
 * решение»): кроме признаков и типа клиента — ключи клиента и сделки, по
 * которым колонки считают РАЗЛИЧНЫХ клиентов и различные сделки (один
 * клиент с признаком на двух записях — один раз). Привязки — тем же
 * разбором, что у хранилища показателей по дням (`resolveCrmBindings`),
 * время события — местное `YYYY-MM-DD HH:mm:ss`, как в хранилище: пути
 * Битрикса и хранилища считают одинаково.
 */

/** Поля привязок записи в списке KPI. */
export interface ReportBindingFields {
    crm?: ListElementField;
    company?: ListElementField;
    /** Дата события — порядок записей одного клиента. */
    eventDate?: ListElementField;
}

export interface ReportTagRow extends ReportBreakdownRow {
    /** Клиент записи: компания, без неё лид, без него — сама запись. */
    clientKey: string;
    /** Сделка записи; нет — сама запись. */
    dealKey: string;
    /** Местное время события `YYYY-MM-DD HH:mm:ss`; нет — null. */
    at: string | null;
    elementId: number;
}

/** Привязки записи — как их хранит хранилище показателей. */
export interface ReportTagRowSource {
    elementId: number;
    /** Местное время события `YYYY-MM-DD HH:mm:ss`; нет — null. */
    eventAt: string | null;
    tags: readonly string[];
    clientType: string | null;
    companyId: number | null;
    leadId: number | null;
    dealId: number | null;
}

const refKey = (prefix: string, id: number): string => `${prefix}_${id}`;

/** Ключ «сама запись» — запись без привязки считается отдельно. */
const ELEMENT_KEY_PREFIX = 'E';

/** Запись (хранилища или разобранная из Битрикса) → строка колонок признаков. */
export function tagRowOf(source: ReportTagRowSource): ReportTagRow {
    const own = refKey(ELEMENT_KEY_PREFIX, source.elementId);
    const clientKey = source.companyId
        ? refKey(CRM_REF_PREFIX.COMPANY, source.companyId)
        : source.leadId
          ? refKey(CRM_REF_PREFIX.LEAD, source.leadId)
          : own;
    return {
        ...breakdownRowOfValues(source.tags, source.clientType),
        clientKey,
        dealKey: source.dealId
            ? refKey(CRM_REF_PREFIX.DEAL, source.dealId)
            : own,
        at: source.eventAt,
        elementId: source.elementId,
    };
}

/**
 * Запись позже другой: по времени события (без времени — раньше всех),
 * при равенстве — по id записи.
 */
export function isLaterTagRow(a: ReportTagRow, b: ReportTagRow): boolean {
    if (a.at !== b.at) {
        if (a.at === null) return false;
        if (b.at === null) return true;
        return a.at > b.at;
    }
    return a.elementId > b.elementId;
}

/** Запись списка из Битрикса → строка колонок признаков. */
export function tagRowOfListElement(
    row: ListElementRow,
    fields: ReportBreakdownFields,
    bindings: ReportBindingFields,
): ReportTagRow {
    const { tags, clientType } = breakdownRowOf(row, fields);
    const refs = resolveCrmBindings(
        scalarsOf(listElementValue(row, bindings.crm)),
        listElementValue(row, bindings.company),
        undefined,
    );
    return tagRowOf({
        elementId: Number(row.ID) || 0,
        eventAt: normalizeBitrixDateTime(
            firstScalar(listElementValue(row, bindings.eventDate)),
        ),
        tags,
        clientType,
        companyId: refs.companyId,
        leadId: refs.leadId,
        dealId: refs.dealId,
    });
}
