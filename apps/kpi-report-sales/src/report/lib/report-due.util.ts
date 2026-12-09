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
    scalarsOf,
    type ListElementField,
} from '../../shared/lib/list-element-value.util';
import type { ListElementRow } from '../../shared/lib/list-elements-batch.util';
import { CALL_EVENT_TYPE_CODES } from '../services/action.service';

/**
 * Показатели «К исполнению» (решение владельца 09.12.2026): сколько клиентов
 * у сотрудника запланировано НА дни периода по дате следующей коммуникации
 * (`sales_kpi_plan_date`) — новые планы и переносы. Считаются клиенты, а не
 * записи: один клиент с несколькими планами на день даёт 1. Дата самой
 * записи (`event_date`) не учитывается — в отличие от «Плана» и
 * «Результативных». Включается настройкой портала `report_view_due_enabled`.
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

/** Действия, создающие план на будущее: новый план и перенос. */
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
    /** Тип события — чтобы разложить строки по группам. */
    eventType?: ListElementField;
    /** Привязки к CRM — ключ клиента для дедупликации. */
    crm?: ListElementField;
    crmCompany?: ListElementField;
    crmContact?: ListElementField;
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

const DEAL_OR_LEAD_REF = /^(D|L)_\d+$/;
const COMPANY_REF = /^CO_(\d+)$/;
const CONTACT_REF = /^C_(\d+)$/;

const digitsOf = (value: string | null): string | null => {
    if (!value) return null;
    const digits = value.replace(/\D/g, '');
    return digits ? digits : null;
};

/**
 * Ключ клиента записи: сделка/лид из поля CRM; при пустом — связка
 * компания/контакт (из своих полей либо из ссылок CRM); при пустом и там —
 * сама запись (ID). Клиент с несколькими планами на день считается один раз.
 */
export function dueClientKey(
    row: ListElementRow,
    fields: ReportDueFields,
): string {
    const refs = scalarsOf(listElementValue(row, fields.crm));
    const dealOrLead = refs.filter(ref => DEAL_OR_LEAD_REF.test(ref)).sort();
    if (dealOrLead.length) return `crm:${dealOrLead.join(',')}`;

    const company =
        digitsOf(firstScalar(listElementValue(row, fields.crmCompany))) ??
        refs.map(ref => COMPANY_REF.exec(ref)?.[1] ?? null).find(Boolean) ??
        null;
    const contact =
        digitsOf(firstScalar(listElementValue(row, fields.crmContact))) ??
        refs.map(ref => CONTACT_REF.exec(ref)?.[1] ?? null).find(Boolean) ??
        null;
    if (company || contact) {
        return `client:${company ?? ''}|${contact ?? ''}`;
    }
    return `row:${firstScalar(row.ID) ?? ''}`;
}

/**
 * Счётчики «К исполнению» по строкам одного сотрудника: уникальные клиенты
 * на группу типов плюс сводный (сумма групп). Строка с неизвестным типом
 * не считается ни в одну группу.
 */
export function countDueClients(
    rows: readonly ListElementRow[],
    columns: readonly ReportDueColumn[],
    fields: ReportDueFields,
    typeCodesById: ReadonlyMap<string, string>,
): Map<FilterInnerCode, number> {
    const clients = new Map<FilterInnerCode, Set<string>>(
        columns.map(column => [column.innerCode, new Set<string>()]),
    );
    for (const row of rows) {
        const typeId = firstScalar(listElementValue(row, fields.eventType));
        const typeCode =
            typeId === null ? undefined : typeCodesById.get(typeId);
        if (!typeCode) continue;
        const column = columns.find(entry =>
            entry.typeCodes.includes(typeCode),
        );
        if (!column) continue;
        clients.get(column.innerCode)?.add(dueClientKey(row, fields));
    }
    const counts = new Map<FilterInnerCode, number>();
    let total = 0;
    for (const [innerCode, keys] of clients) {
        counts.set(innerCode, keys.size);
        total += keys.size;
    }
    counts.set(REPORT_DUE_TOTAL_COLUMN.innerCode, total);
    return counts;
}
