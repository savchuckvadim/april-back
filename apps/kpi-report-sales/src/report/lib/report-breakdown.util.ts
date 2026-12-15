import {
    clientTypeBucketOf,
    REPORT_CLIENT_TYPE_BUCKET_NAMES,
    reportClientTypeBuckets,
    reportClientTypeColumnCode,
    reportTagColumnCode,
    type ReportClientTypeBucket,
} from '@lib/portal-lib/store/app-settings';
import type {
    Filter,
    FilterInnerCode,
    ReportBreakdownInnerCode,
} from '../../shared/dto/kpi.dto';
import {
    firstScalar,
    listElementValue,
    scalarsOf,
    type ListElementField,
} from '../../shared/lib/list-element-value.util';
import type { ListElementRow } from '../../shared/lib/list-elements-batch.util';
import type { ReportViewBreakdowns } from './report-view-options';

/**
 * Подколонки показателей (настройки портала report_view_tag_columns и
 * report_view_client_type_split): «в т. ч. <признак>» и «бюджет /
 * коммерсы / прочие». Считаются по записям списка KPI тех же колонок-
 * действий, что и базовый показатель (у сводных «План»/«Результативные» —
 * их состав): признак — поле записи `tags` (многозначное, коды), тип
 * клиента — поле `client_type` (код на момент события). Корзины типа
 * клиента — по настройке портала (`clientTypeCommerceMerge`): запись
 * несёт сырой код, корзину решает подколонка. Чистые функции.
 */

/** Поля списка KPI для подколонок; нет поля в слепке — undefined. */
export interface ReportBreakdownFields {
    tags?: ListElementField;
    clientType?: ListElementField;
}

/** Базовая колонка, у которой могут быть подколонки: действие или сводная. */
export interface ReportBreakdownBase {
    innerCode: FilterInnerCode;
    name: string;
    template: Filter;
    /** Колонки-действия, чьи записи составляют показатель. */
    sourceInnerCodes: readonly FilterInnerCode[];
}

/** Подколонка: признак (или нет) и корзина типа клиента (или нет). */
export interface ReportBreakdownColumn {
    innerCode: FilterInnerCode;
    name: string;
    template: Filter;
    sourceInnerCodes: readonly FilterInnerCode[];
    tag: string | null;
    bucket: ReportClientTypeBucket | null;
    /** Корзины «ИП, физлица, адвокаты — в коммерцию» (иначе — по умолчанию). */
    commerceMerged: boolean;
}

const tagCodeOf = (base: FilterInnerCode, tag: string): FilterInnerCode =>
    reportTagColumnCode(base, tag) as ReportBreakdownInnerCode;

const bucketCodeOf = (
    base: FilterInnerCode,
    bucket: ReportClientTypeBucket,
): FilterInnerCode =>
    reportClientTypeColumnCode(base, bucket) as ReportBreakdownInnerCode;

/** Подколонки разреза по типу клиента у колонки (базовой или признака). */
function bucketColumns(
    innerCode: FilterInnerCode,
    name: string,
    base: ReportBreakdownBase,
    tag: string | null,
    commerceMerged: boolean,
): ReportBreakdownColumn[] {
    return reportClientTypeBuckets(commerceMerged).map(bucket => ({
        innerCode: bucketCodeOf(innerCode, bucket),
        name: `${name}: ${REPORT_CLIENT_TYPE_BUCKET_NAMES[bucket]}`,
        template: base.template,
        sourceInnerCodes: base.sourceInnerCodes,
        tag,
        bucket,
        commerceMerged,
    }));
}

/**
 * Подколонки базовой колонки в порядке показа: сначала разрез самой
 * колонки, затем по признакам (в порядке настройки) — подколонка признака
 * и сразу её разрез. Без поля признаков нет подколонок признаков, без поля
 * типа клиента — разреза: на портале без полей колонок нет и при заданных
 * настройках (составы отчёта и каталога названий совпадают).
 */
export function breakdownColumnsOf(
    base: ReportBreakdownBase,
    options: ReportViewBreakdowns,
    fields: ReportBreakdownFields,
): ReportBreakdownColumn[] {
    const split = new Set(options.clientTypeSplit ?? []);
    const merged = options.clientTypeCommerceMerge === true;
    const baseName = base.name.trim();
    const columns: ReportBreakdownColumn[] = [];
    if (fields.clientType && split.has(base.innerCode)) {
        columns.push(
            ...bucketColumns(base.innerCode, baseName, base, null, merged),
        );
    }
    if (!fields.tags) return columns;
    for (const tagColumn of options.tagColumns ?? []) {
        if (!tagColumn.indicators.includes(base.innerCode)) continue;
        const innerCode = tagCodeOf(base.innerCode, tagColumn.tag);
        const name = `${baseName} в т. ч. ${tagColumn.title}`;
        columns.push({
            innerCode,
            name,
            template: base.template,
            sourceInnerCodes: base.sourceInnerCodes,
            tag: tagColumn.tag,
            bucket: null,
            commerceMerged: merged,
        });
        if (fields.clientType && split.has(innerCode)) {
            columns.push(
                ...bucketColumns(innerCode, name, base, tagColumn.tag, merged),
            );
        }
    }
    return columns;
}

/** Признаки и код типа клиента одной записи (корзину решает подколонка). */
export interface ReportBreakdownRow {
    tags: readonly string[];
    clientType: string | null;
}

/**
 * Признаки (коды) и код типа клиента записи → строка подколонок. Общее для
 * записи из Битрикса и строки хранилища показателей по дням.
 */
export function breakdownRowOfValues(
    tags: readonly string[],
    clientType: string | null,
): ReportBreakdownRow {
    return { tags, clientType };
}

/** Запись списка → признаки (коды) и код типа клиента. */
export function breakdownRowOf(
    row: ListElementRow,
    fields: ReportBreakdownFields,
): ReportBreakdownRow {
    return breakdownRowOfValues(
        scalarsOf(listElementValue(row, fields.tags)),
        firstScalar(listElementValue(row, fields.clientType)),
    );
}

/** Запись подходит подколонке: есть её признак и (если задана) её корзина. */
const matches = (
    row: ReportBreakdownRow,
    column: ReportBreakdownColumn,
): boolean =>
    (column.tag === null || row.tags.includes(column.tag)) &&
    (column.bucket === null ||
        clientTypeBucketOf(row.clientType, column.commerceMerged) ===
            column.bucket);

/**
 * Значение подколонки у сотрудника: число записей колонок-источников,
 * подходящих по признаку и корзине. Нет записей источника — 0.
 */
export function countBreakdownColumn(
    column: ReportBreakdownColumn,
    rowsBySource: ReadonlyMap<FilterInnerCode, readonly ReportBreakdownRow[]>,
): number {
    let count = 0;
    for (const source of column.sourceInnerCodes) {
        for (const row of rowsBySource.get(source) ?? []) {
            if (matches(row, column)) count += 1;
        }
    }
    return count;
}
