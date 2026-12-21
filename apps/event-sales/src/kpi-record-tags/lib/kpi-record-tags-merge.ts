import {
    EnumSalesKpiEventAction,
    EnumSalesKpiEventType,
} from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list.enum';
import {
    EVENT_TAG_GROUP,
    eventSignTags,
    EventTagDefinition,
    isAutoEventTagCode,
    saleSourceTags,
} from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import { EVENT_TYPE_TO_KPI_ITEM } from '../../event-report/services/kpi-list/event-report-kpi-payload.builder';
import type { EventReportEventType } from '../../event-report/types/event-report.event-codes';

/** Вид записи KPI: коды пунктов «Тип события» и «Действие» (без префикса). */
export interface KpiRecordKind {
    readonly eventType: string | null;
    readonly eventAction: string | null;
}

/** Состоявшееся событие — у планов признаки не правятся. */
export const isDoneRecord = (kind: KpiRecordKind): boolean =>
    kind.eventAction === EnumSalesKpiEventAction.done;

/** Финал работы: «Продажа» или «Отказ». */
export const isFinalRecord = (kind: KpiRecordKind): boolean =>
    kind.eventType === EnumSalesKpiEventType.ev_success ||
    kind.eventType === EnumSalesKpiEventType.ev_fail;

/** Финальная запись «Продажа» — только у неё источник продажи. */
export const isSaleFinalRecord = (kind: KpiRecordKind): boolean =>
    kind.eventType === EnumSalesKpiEventType.ev_success && isDoneRecord(kind);

/** Копия уникальной презентации: только в KPI, правится вместе с исходной. */
export const isUniqCopyRecord = (kind: KpiRecordKind): boolean =>
    kind.eventType === EnumSalesKpiEventType.presentation_uniq ||
    kind.eventType === EnumSalesKpiEventType.presentation_contact_uniq;

/**
 * Типы отчёта, которым соответствует пункт «Тип события» записи (обратная
 * карта EVENT_TYPE_TO_KPI_ITEM: «Звонок» — тёплый, доработка, поставка,
 * документ). Копии уникальных — презентация. null — любой тип: финал
 * несёт свой тип (ev_success/ev_fail), тип отчёта в записи не хранится —
 * правке доступны все признаки каталога.
 */
export function reportTypesOfRecord(
    kind: KpiRecordKind,
): readonly EventReportEventType[] | null {
    if (isFinalRecord(kind)) return null;
    const itemCode = isUniqCopyRecord(kind)
        ? EnumSalesKpiEventType.presentation
        : kind.eventType;
    return (
        Object.keys(EVENT_TYPE_TO_KPI_ITEM) as EventReportEventType[]
    ).filter(type => EVENT_TYPE_TO_KPI_ITEM[type] === itemCode);
}

/** Признак подходит записи: пустые types — для всех, иначе пересечение. */
const appliesTo = (
    tag: EventTagDefinition,
    types: readonly EventReportEventType[] | null,
): boolean =>
    types === null ||
    tag.types.length === 0 ||
    tag.types.some(type => (types as readonly string[]).includes(type));

/**
 * Что можно отметить в записи: обычные признаки каталога, подходящие типу
 * записи, и — только у финала «Продажа» — источники продажи. Порядок —
 * каталога.
 */
export function editableTagsOf(
    kind: KpiRecordKind,
    catalog: readonly EventTagDefinition[],
): EventTagDefinition[] {
    const types = reportTypesOfRecord(kind);
    const signs = eventSignTags(catalog).filter(tag => appliesTo(tag, types));
    const sources = isSaleFinalRecord(kind) ? saleSourceTags(catalog) : [];
    const editable = new Set([...signs, ...sources].map(tag => tag.code));
    return catalog.filter(tag => editable.has(tag.code));
}

/** Отмеченные сейчас из тех, что можно править. */
export function editableCodesOf(
    current: readonly string[],
    editable: readonly EventTagDefinition[],
): string[] {
    const marked = new Set(current);
    return editable.filter(tag => marked.has(tag.code)).map(tag => tag.code);
}

/**
 * Новый набор признаков записи: выбранные из тех, что можно править (в
 * порядке каталога; источник — первый по каталогу), плюс всё, что правке
 * недоступно, — автопризнаки, коды вне каталога (удалённые из него),
 * неподходящие типу записи — как было.
 */
export function mergeRecordTags(
    current: readonly string[],
    chosen: readonly string[],
    editable: readonly EventTagDefinition[],
): string[] {
    const editableCodes = new Set(editable.map(tag => tag.code));
    const picked = new Set(chosen);
    let sourceTaken = false;
    const next = editable
        .filter(tag => picked.has(tag.code))
        .filter(tag => {
            if (tag.group !== EVENT_TAG_GROUP.saleSource) return true;
            if (sourceTaken) return false;
            sourceTaken = true;
            return true;
        })
        .map(tag => tag.code);
    const kept = current.filter(
        code => isAutoEventTagCode(code) || !editableCodes.has(code),
    );
    return [...new Set([...next, ...kept])];
}

/** Источник продажи набора (первый код группы); нет — null. */
export function saleSourceOfTags(
    tags: readonly string[],
    catalog: readonly EventTagDefinition[],
): string | null {
    const marked = new Set(tags);
    return (
        saleSourceTags(catalog).find(tag => marked.has(tag.code))?.code ?? null
    );
}

/** Что не так с выбором источника: несколько или нет при обязательном. */
export const CHOSEN_SALE_SOURCE_ISSUE = {
    multiple: 'multiple',
    missing: 'missing',
} as const;
export type ChosenSaleSourceIssue =
    (typeof CHOSEN_SALE_SOURCE_ISSUE)[keyof typeof CHOSEN_SALE_SOURCE_ISSUE];

/**
 * Выбор источника при правке — то же условие, что при отчёте: ровно один;
 * обязателен (`require_sale_source`), только если источники в каталоге
 * есть и запись — финал продажи.
 */
export function chosenSaleSourceIssue(
    chosen: readonly string[],
    editable: readonly EventTagDefinition[],
    required: boolean,
): ChosenSaleSourceIssue | null {
    const sources = saleSourceTags(editable);
    if (!sources.length) return null;
    const picked = new Set(chosen);
    const count = sources.filter(tag => picked.has(tag.code)).length;
    if (count > 1) return CHOSEN_SALE_SOURCE_ISSUE.multiple;
    if (count === 0 && required) return CHOSEN_SALE_SOURCE_ISSUE.missing;
    return null;
}

/** Одинаковый набор кодов (порядок не важен) — для проверки 409. */
export function sameCodeSet(
    left: readonly string[],
    right: readonly string[],
): boolean {
    const a = new Set(left);
    const b = new Set(right);
    return a.size === b.size && [...a].every(code => b.has(code));
}
