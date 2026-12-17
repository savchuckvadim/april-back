import { PBX_CLIENT_TYPE_CODE } from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-client-type.const';
import {
    AUTO_EVENT_TAG_CODE,
    REPORT_CLIENT_TYPE_BUCKET,
    REPORT_TAG_INDICATOR_CODE,
    REPORT_TAKEN_TO_WORK_BUCKET_NAMES,
    REPORT_TAKEN_TO_WORK_BUCKETS,
    reportClientTypeColumnCode,
    type AutoEventTagCode,
    type ReportTakenToWorkBucket,
} from '@lib/portal-lib/store/app-settings';
import type {
    FilterInnerCode,
    ReportBreakdownInnerCode,
} from '../../shared/dto/kpi.dto';
import type { ReportBreakdownFields } from './report-breakdown.util';
import { isLaterTagRow, type ReportTagRow } from './report-tag-rows.util';
import type {
    ReportViewFlags,
    ReportViewTagIndicators,
} from './report-view-options';

/**
 * Колонки автоматических признаков (решения владельца 17.12.2026, отчёт
 * alfacentr, ревью): «Взято в работу» (всего, бюджет, коммерсы) — сколько
 * РАЗЛИЧНЫХ клиентов (компаний, без компании — лидов) с признаком у
 * сотрудника за период, «На решение» — сколько различных СДЕЛОК; признак на
 * записи любого типа события и действия. Так lead-to-work и отчёт по ХО
 * об одном клиенте дают одну единицу. Каждая — за своей настройкой
 * портала; без поля «Признаки события» в списке KPI колонок нет. Чистые
 * функции: общие для отчёта из Битрикса и из хранилища показателей.
 */

/** Что считает колонка: различных клиентов или различные сделки. */
export const REPORT_TAG_INDICATOR_UNIT = {
    client: 'client',
    deal: 'deal',
} as const;
export type ReportTagIndicatorUnit =
    (typeof REPORT_TAG_INDICATOR_UNIT)[keyof typeof REPORT_TAG_INDICATOR_UNIT];

/** Колонки признаков: код, название, признак, настройка и разрез. */
export const REPORT_TAG_INDICATORS = [
    {
        innerCode: REPORT_TAG_INDICATOR_CODE.takenToWork,
        name: 'Взято в работу',
        tag: AUTO_EVENT_TAG_CODE.takenToWork,
        flag: 'takenToWorkEnabled',
        split: true,
        unit: REPORT_TAG_INDICATOR_UNIT.client,
    },
    {
        innerCode: REPORT_TAG_INDICATOR_CODE.sentToDecision,
        name: 'На решение',
        tag: AUTO_EVENT_TAG_CODE.sentToDecision,
        flag: 'sentToDecisionEnabled',
        split: false,
        unit: REPORT_TAG_INDICATOR_UNIT.deal,
    },
] as const satisfies readonly {
    innerCode: FilterInnerCode;
    name: string;
    tag: AutoEventTagCode;
    flag: keyof ReportViewFlags;
    /** Разрез «бюджет / коммерсы». */
    split: boolean;
    unit: ReportTagIndicatorUnit;
}[];

/** Колонка признака: всего или корзина типа клиента. */
export interface ReportTagIndicatorColumn {
    innerCode: FilterInnerCode;
    name: string;
    tag: AutoEventTagCode;
    unit: ReportTagIndicatorUnit;
    bucket: ReportTakenToWorkBucket | null;
    /** Коды «Тип Клиента» корзины; у «всего» — null (любой, и без типа). */
    clientTypes: readonly string[] | null;
}

/** Настройки, от которых зависят колонки признаков. */
export type ReportTagIndicatorsOptions = Pick<
    ReportViewFlags,
    'takenToWorkEnabled' | 'sentToDecisionEnabled'
> &
    ReportViewTagIndicators;

/** Коды типов корзины: бюджет — Бюджетники, коммерция — по настройке. */
const bucketTypes = (
    bucket: ReportTakenToWorkBucket,
    commerceTypes: readonly string[],
): readonly string[] =>
    bucket === REPORT_CLIENT_TYPE_BUCKET.state
        ? [PBX_CLIENT_TYPE_CODE.state]
        : commerceTypes;

/**
 * Колонки признаков по настройкам: «всего» и сразу за ней корзины разреза
 * (только при поле «Тип клиента» в списке). Порядок — как в
 * {@link REPORT_TAG_INDICATORS}.
 */
export function tagIndicatorColumnsOf(
    options: ReportTagIndicatorsOptions,
    fields: ReportBreakdownFields,
): ReportTagIndicatorColumn[] {
    if (!fields.tags) return [];
    const commerceTypes = options.takenToWorkCommerceTypes ?? [];
    return REPORT_TAG_INDICATORS.filter(
        indicator => options[indicator.flag] === true,
    ).flatMap(indicator => {
        const total: ReportTagIndicatorColumn = {
            innerCode: indicator.innerCode,
            name: indicator.name,
            tag: indicator.tag,
            unit: indicator.unit,
            bucket: null,
            clientTypes: null,
        };
        if (!indicator.split || !fields.clientType) return [total];
        return [
            total,
            ...REPORT_TAKEN_TO_WORK_BUCKETS.map(bucket => ({
                innerCode: reportClientTypeColumnCode(
                    indicator.innerCode,
                    bucket,
                ) as ReportBreakdownInnerCode,
                name: `${indicator.name}: ${REPORT_TAKEN_TO_WORK_BUCKET_NAMES[bucket]}`,
                tag: indicator.tag,
                unit: indicator.unit,
                bucket,
                clientTypes: bucketTypes(bucket, commerceTypes),
            })),
        ];
    });
}

/**
 * Коды всех колонок признака по его настройке (всего и корзины разреза) —
 * для своих названий, которые выключаются вместе с настройкой.
 */
export function tagIndicatorInnerCodes(
    flag: (typeof REPORT_TAG_INDICATORS)[number]['flag'],
): string[] {
    return REPORT_TAG_INDICATORS.filter(
        indicator => indicator.flag === flag,
    ).flatMap(indicator => [
        indicator.innerCode,
        ...(indicator.split
            ? REPORT_TAKEN_TO_WORK_BUCKETS.map(bucket =>
                  reportClientTypeColumnCode(indicator.innerCode, bucket),
              )
            : []),
    ]);
}

/** Признаки, по которым нужна выборка записей (без повторов). */
export const tagIndicatorTags = (
    columns: readonly ReportTagIndicatorColumn[],
): AutoEventTagCode[] => [...new Set(columns.map(column => column.tag))];

/**
 * Значение колонки у сотрудника: число различных клиентов (или сделок) в
 * его записях за период с признаком колонки. Корзина (решение владельца
 * 17.12.2026) — по типу клиента его ПОСЛЕДНЕЙ записи с признаком за
 * период (по времени события, при равенстве — по id): клиент попадает ровно
 * в одну корзину, а без типа у последней записи — только во «всего»;
 * «бюджет + коммерсы» не больше «всего».
 */
export function countTagIndicator(
    column: ReportTagIndicatorColumn,
    rows: readonly ReportTagRow[],
): number {
    const latest = new Map<string, ReportTagRow>();
    for (const row of rows) {
        if (!row.tags.includes(column.tag)) continue;
        const key =
            column.unit === REPORT_TAG_INDICATOR_UNIT.deal
                ? row.dealKey
                : row.clientKey;
        const current = latest.get(key);
        if (!current || isLaterTagRow(row, current)) latest.set(key, row);
    }
    const types = column.clientTypes;
    if (types === null) return latest.size;
    return [...latest.values()].filter(
        row => row.clientType !== null && types.includes(row.clientType),
    ).length;
}
