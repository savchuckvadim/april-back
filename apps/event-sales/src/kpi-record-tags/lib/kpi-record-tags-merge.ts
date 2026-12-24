import {
    EnumSalesKpiEventAction,
    EnumSalesKpiEventType,
} from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list.enum';
import {
    eventSignTags,
    EventTagDefinition,
    isAutoEventTagCode,
    isSaleSourceTag,
    pickSaleSources,
    saleSourceTags,
} from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import {
    KPI_RECORD_TAG_OPTION_GROUP,
    type KpiRecordTagOptionGroup,
} from '../kpi-record-tags.const';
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
 * Что можно отметить в записи — по тем же правилам, по которым отчёт пишет
 * признаки: обычные признаки каталога, подходящие типу записи (у финала —
 * все, кроме признаков с типом `sale`), и — только у финала «Продажа» —
 * источники продажи (признак с двумя ролями здесь — источник). Порядок —
 * каталога.
 */
export function editableTagsOf(
    kind: KpiRecordKind,
    catalog: readonly EventTagDefinition[],
): EventTagDefinition[] {
    const types = reportTypesOfRecord(kind);
    const isFinal = isFinalRecord(kind);
    const signs = eventSignTags(catalog).filter(
        tag => appliesTo(tag, types) && !(isFinal && isSaleSourceTag(tag)),
    );
    const sources = isSaleFinalRecord(kind) ? saleSourceTags(catalog) : [];
    const editable = new Set([...signs, ...sources].map(tag => tag.code));
    return catalog.filter(tag => editable.has(tag.code));
}

/**
 * Вид варианта правки: источник продажи — у финала «Продажа» для признаков
 * с типом `sale`; иначе обычный признак (null). Хранится не в каталоге,
 * а выводится из записи: «Юрфорум» у презентации — признак, у «Продажи» —
 * источник.
 */
export function optionGroupOf(
    kind: KpiRecordKind,
    tag: EventTagDefinition,
): KpiRecordTagOptionGroup | null {
    return isSaleFinalRecord(kind) && isSaleSourceTag(tag)
        ? KPI_RECORD_TAG_OPTION_GROUP.saleSource
        : null;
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
 * порядке каталога, источников — сколько выбрано), плюс всё, что правке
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
    const next = editable
        .filter(tag => picked.has(tag.code))
        .map(tag => tag.code);
    const kept = current.filter(
        code => isAutoEventTagCode(code) || !editableCodes.has(code),
    );
    return [...new Set([...next, ...kept])];
}

/**
 * Источники продажи набора признаков: коды источников каталога в порядке
 * каталога. У финала «Продажа» это и есть источники продажи — обычные
 * признаки с типом `sale` на финал не пишутся.
 */
export function saleSourcesOfTags(
    tags: readonly string[],
    catalog: readonly EventTagDefinition[],
): string[] {
    return pickSaleSources(catalog, tags);
}

/**
 * Источники продажи, записанные на финале, — для поиска сделки, которую
 * эта запись заполнила: источники каталога и коды, которых в каталоге уже
 * нет (ушедший источник; поле сделки писалось при каталоге своего дня).
 * Автопризнаки и известные каталогу признаки события — мимо.
 */
export function recordedSaleSources(
    tags: readonly string[],
    catalog: readonly EventTagDefinition[],
): string[] {
    const known = new Set(catalog.map(tag => tag.code));
    const gone = tags.filter(
        code => !known.has(code) && !isAutoEventTagCode(code),
    );
    return [...new Set([...saleSourcesOfTags(tags, catalog), ...gone])];
}

/**
 * Источник при правке — то же условие, что при отчёте: обязателен
 * (`require_sale_source`) — хотя бы один; только если среди вариантов
 * правки есть источники (финал продажи).
 */
export function saleSourceMissing(
    chosen: readonly string[],
    editable: readonly EventTagDefinition[],
    required: boolean,
): boolean {
    if (!required) return false;
    const sources = saleSourceTags(editable);
    if (!sources.length) return false;
    const picked = new Set(chosen);
    return !sources.some(tag => picked.has(tag.code));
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
