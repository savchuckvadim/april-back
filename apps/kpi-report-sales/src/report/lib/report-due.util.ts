import type {
    IField,
    IFieldItem,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import {
    EnumSalesKpiEventAction,
    EnumSalesKpiEventType,
} from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list.enum';
import type { Filter, FilterInnerCode } from '../../shared/dto/kpi.dto';
import {
    firstScalar,
    listElementValue,
    type ListElementField,
} from '../../shared/lib/list-element-value.util';
import type { ListElementRow } from '../../shared/lib/list-elements-batch.util';
import { CALL_EVENT_TYPE_CODES } from '../services/action.service';

/**
 * Показатели «К исполнению» (решение владельца 09.12.2026): сколько дел у
 * сотрудника назначено НА дни периода по дате следующей коммуникации
 * (`sales_kpi_plan_date`). Дело — каждая запись списка KPI с действием
 * «план» или «перенос», у которой дата следующей коммуникации попадает в
 * период; переносы тоже считаются, по клиентам записи не схлопываются
 * (пять презентаций одного клиента на день — 5). Дата самой записи
 * (`event_date`) не учитывается — в отличие от «Плана» и «Результативных».
 * Включается настройкой портала `report_view_due_enabled`.
 */

/** Описание колонки «К исполнению» одной группы типов события. */
export interface ReportDueColumnDef {
    innerCode: FilterInnerCode;
    name: string;
    /** Колонка «План» группы в отчёте: есть она — есть и «К исполнению». */
    planInnerCode: FilterInnerCode;
    /** Типы события группы (коды item'ов поля «тип события»). */
    typeCodes: readonly string[];
}

/** Сводная колонка: сумма трёх групп. */
export const REPORT_DUE_TOTAL_COLUMN = {
    innerCode: 'result_communication_due',
    name: 'К исполнению',
} as const satisfies { innerCode: FilterInnerCode; name: string };

/**
 * Группы «К исполнению». Уникальные презентации (`presentation_uniq`,
 * `presentation_contact_uniq`) не входят — как не входят и в «План».
 */
export const REPORT_DUE_COLUMN_DEFS: readonly ReportDueColumnDef[] = [
    {
        innerCode: 'call_due',
        name: 'К исполнению: звонок',
        planInnerCode: 'call_plan',
        typeCodes: CALL_EVENT_TYPE_CODES,
    },
    {
        innerCode: 'site_due',
        name: 'К исполнению: заявка',
        planInnerCode: 'site_plan',
        typeCodes: [EnumSalesKpiEventType.site],
    },
    {
        innerCode: 'presentation_due',
        name: 'К исполнению: презентация',
        planInnerCode: 'presentation_plan',
        typeCodes: [EnumSalesKpiEventType.presentation],
    },
];

/** innerCode всех колонок «К исполнению»: сводная и группы. */
export const REPORT_DUE_INNER_CODES: readonly FilterInnerCode[] = [
    REPORT_DUE_TOTAL_COLUMN.innerCode,
    ...REPORT_DUE_COLUMN_DEFS.map(def => def.innerCode),
];

/** Действия, создающие дело на будущее: новый план и перенос. */
export const REPORT_DUE_ACTION_CODES: readonly string[] = [
    EnumSalesKpiEventAction.plan,
    EnumSalesKpiEventAction.pound,
];

/** Колонка «К исполнению» портала: описание + действие «План» группы как шаблон KPI. */
export interface ReportDueColumn extends ReportDueColumnDef {
    template: Filter;
}

/** Поля списка KPI, нужные «К исполнению»; нет поля в слепке — undefined. */
export interface ReportDueFields {
    /** Дата следующей коммуникации — без неё показателя нет. */
    planDate?: ListElementField;
    /** Тип события — чтобы разложить записи по группам. */
    eventType?: ListElementField;
}

/** Поле слепка → ключи фильтра и значения (camel и сырой id, как в дайджесте). */
export function listElementFieldOf(
    field: IField | undefined,
): ListElementField | undefined {
    if (!field) return undefined;
    const camel = String(field.bitrixCamelId ?? '').trim();
    const raw = String(field.bitrixId ?? '').trim();
    const filterKey = camel || raw;
    if (!filterKey) return undefined;
    return { filterKey, valueKeys: [...new Set([camel, raw].filter(Boolean))] };
}

/**
 * Колонки «К исполнению» портала: только группы, у которых в отчёте есть
 * колонка «План», и только если в списке есть поле даты следующей
 * коммуникации и поле типа. Пусто — колонок нет (считать нечего).
 */
export function reportDueColumns(
    reported: readonly Filter[],
    fields: ReportDueFields,
): ReportDueColumn[] {
    if (!fields.planDate || !fields.eventType) return [];
    return REPORT_DUE_COLUMN_DEFS.flatMap(def => {
        const template = reported.find(
            action => action.innerCode === def.planInnerCode,
        );
        return template ? [{ ...def, template }] : [];
    });
}

/** bitrixId item'ов с нужными кодами (строками — как в фильтрах списка). */
export function fieldItemIds(
    items: readonly IFieldItem[] | undefined,
    codes: readonly string[],
): string[] {
    return (items ?? [])
        .filter(item => codes.includes(String(item.code)))
        .map(item => String(item.bitrixId));
}

/** bitrixId item'а типа → код типа, только для типов групп «К исполнению». */
export function dueTypeCodesById(
    typeItems: readonly IFieldItem[] | undefined,
    columns: readonly ReportDueColumn[],
): Map<string, string> {
    const wanted = new Set(columns.flatMap(column => column.typeCodes));
    return new Map(
        (typeItems ?? [])
            .filter(item => wanted.has(String(item.code)))
            .map(item => [String(item.bitrixId), String(item.code)]),
    );
}

/** Код типа события записи (только типы групп «К исполнению»); нет — undefined. */
function dueTypeCodeOf(
    row: ListElementRow,
    fields: ReportDueFields,
    typeCodesById: ReadonlyMap<string, string>,
): string | undefined {
    const typeId = firstScalar(listElementValue(row, fields.eventType));
    return typeId === null ? undefined : typeCodesById.get(typeId);
}

/**
 * Счётчики «К исполнению» по кодам типов событий записей одного
 * сотрудника: число записей на группу типов плюс сводный (сумма групп).
 * Каждая запись — отдельное дело; тип вне групп (или неизвестный) не
 * считается ни в одну. Общее для выборки из Битрикса и хранилища
 * показателей по дням (там тип записи уже кодом).
 */
export function countDueTypeCodes(
    typeCodes: Iterable<string | undefined>,
    columns: readonly ReportDueColumn[],
): Map<FilterInnerCode, number> {
    const counts = new Map<FilterInnerCode, number>(
        columns.map(column => [column.innerCode, 0]),
    );
    for (const typeCode of typeCodes) {
        if (typeCode === undefined) continue;
        const column = columns.find(entry =>
            entry.typeCodes.includes(typeCode),
        );
        if (!column) continue;
        counts.set(column.innerCode, (counts.get(column.innerCode) ?? 0) + 1);
    }
    let total = 0;
    for (const count of counts.values()) total += count;
    counts.set(REPORT_DUE_TOTAL_COLUMN.innerCode, total);
    return counts;
}

/**
 * Счётчики «К исполнению» по записям одного сотрудника из Битрикса: тип
 * записи — bitrixId пункта, переводится в код (`dueTypeCodesById`), дальше
 * общий счёт по кодам.
 */
export function countDueRows(
    rows: readonly ListElementRow[],
    columns: readonly ReportDueColumn[],
    fields: ReportDueFields,
    typeCodesById: ReadonlyMap<string, string>,
): Map<FilterInnerCode, number> {
    return countDueTypeCodes(
        rows.map(row => dueTypeCodeOf(row, fields, typeCodesById)),
        columns,
    );
}
