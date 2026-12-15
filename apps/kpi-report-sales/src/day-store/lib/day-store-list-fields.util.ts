/**
 * Поля списка «ОП KPI» для хранилища показателей по дням. Коды полей —
 * только из `EnumSalesKpiFieldCode` (правило pbx-typing). Как в старом
 * отчёте (`findKpiListReportFields`): поле с повтором кода — последнее,
 * коды пунктов — СЫРЫЕ, без снятия префикса списка: строка хранилища
 * совпадает с пунктом отчёта по тому же коду. Текстовые поля записи
 * (название, комментарий) хранилище не читает.
 */
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import type {
    IField,
    IFieldItem,
    IPBXList,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import { EnumSalesKpiFieldCode } from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list.enum';
import { SALES_LIST_CODES } from '@lib/portal-lib/pbx/pbx-sales-list-reader/type/sales-list-record.type';
import {
    hasFieldKey,
    toField,
    type KpiListField,
} from '../../shared/lib/kpi-list-fields.util';

/** Список не настроен — загружать нечего; день помечается ошибкой. */
export class DayStoreListConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'DayStoreListConfigError';
    }
}

/** Выпадающие поля записи: bitrixId пункта → сырой код пункта. */
export interface DayStoreEnumMaps {
    eventType: Map<string, string>;
    eventAction: Map<string, string>;
    workStatus: Map<string, string>;
    resultStatus: Map<string, string>;
    noresultReason: Map<string, string>;
    failReason: Map<string, string>;
}

export interface DayStoreListFields {
    listId: string;
    eventType: KpiListField;
    eventAction: KpiListField;
    eventDate: KpiListField;
    responsible: KpiListField;
    planDate?: KpiListField;
    workStatus?: KpiListField;
    resultStatus?: KpiListField;
    noresultReason?: KpiListField;
    failReason?: KpiListField;
    crm?: KpiListField;
    crmCompany?: KpiListField;
    crmContact?: KpiListField;
    tags?: KpiListField;
    clientType?: KpiListField;
    items: DayStoreEnumMaps;
}

type PortalModelLike = Pick<PortalModel, 'getListByCode'>;

/** bitrixId пункта → сырой код (как в Filter.actionItem.code отчёта). */
export function rawItemCodes(field: IField | undefined): Map<string, string> {
    const items: IFieldItem[] = field?.items ?? field?.bitrixfielditems ?? [];
    return new Map(
        items
            .filter(
                item => item.bitrixId !== undefined && item.bitrixId !== null,
            )
            .map(item => [String(item.bitrixId), String(item.code ?? '')]),
    );
}

/** Поля списка по коду: повтор кода — последнее поле (как у старого отчёта). */
function fieldsByCode(list: IPBXList): Map<string, IField> {
    const byCode = new Map<string, IField>();
    for (const field of list.bitrixfields ?? []) {
        byCode.set(String(field.code), field);
    }
    return byCode;
}

/**
 * Поля и пункты списка. Тип, действие, дата события и ответственный
 * обязательны — без них строка хранилища недостоверна (ошибка дня);
 * остальные опциональны (нет поля — нет значения в строке).
 */
export function resolveDayStoreListFields(
    portalModel: PortalModelLike,
): DayStoreListFields {
    const list = portalModel.getListByCode(SALES_LIST_CODES.kpi);
    if (!list?.bitrixId) {
        throw new DayStoreListConfigError(
            'Список sales_kpi не настроен на портале — хранилище не загружается.',
        );
    }
    const byCode = fieldsByCode(list);
    const fieldOf = (code: EnumSalesKpiFieldCode): IField | undefined =>
        byCode.get(code);
    const required = (code: EnumSalesKpiFieldCode): KpiListField => {
        const field = fieldOf(code);
        if (!hasFieldKey(field)) {
            throw new DayStoreListConfigError(
                `В списке sales_kpi нет поля ${code} — хранилище не загружается.`,
            );
        }
        return toField(list, field);
    };
    const optional = (
        code: EnumSalesKpiFieldCode,
    ): KpiListField | undefined => {
        const field = fieldOf(code);
        return hasFieldKey(field) ? toField(list, field) : undefined;
    };
    const codes = (code: EnumSalesKpiFieldCode): Map<string, string> =>
        rawItemCodes(fieldOf(code));

    return {
        listId: String(list.bitrixId),
        eventType: required(EnumSalesKpiFieldCode.event_type),
        eventAction: required(EnumSalesKpiFieldCode.event_action),
        eventDate: required(EnumSalesKpiFieldCode.event_date),
        responsible: required(EnumSalesKpiFieldCode.responsible),
        planDate: optional(EnumSalesKpiFieldCode.plan_date),
        workStatus: optional(EnumSalesKpiFieldCode.op_work_status),
        resultStatus: optional(EnumSalesKpiFieldCode.op_result_status),
        noresultReason: optional(EnumSalesKpiFieldCode.op_noresult_reason),
        failReason: optional(EnumSalesKpiFieldCode.op_fail_reason),
        crm: optional(EnumSalesKpiFieldCode.crm),
        crmCompany: optional(EnumSalesKpiFieldCode.crm_company),
        crmContact: optional(EnumSalesKpiFieldCode.crm_contact),
        tags: optional(EnumSalesKpiFieldCode.tags),
        clientType: optional(EnumSalesKpiFieldCode.client_type),
        items: {
            eventType: codes(EnumSalesKpiFieldCode.event_type),
            eventAction: codes(EnumSalesKpiFieldCode.event_action),
            workStatus: codes(EnumSalesKpiFieldCode.op_work_status),
            resultStatus: codes(EnumSalesKpiFieldCode.op_result_status),
            noresultReason: codes(EnumSalesKpiFieldCode.op_noresult_reason),
            failReason: codes(EnumSalesKpiFieldCode.op_fail_reason),
        },
    };
}

/**
 * Поля select для lists.element.get: ID и свойства с датами, кодами и
 * номерами. NAME, название, комментарий и другие тексты не запрашиваются.
 */
export function dayStoreSelectFields(fields: DayStoreListFields): string[] {
    const props = [
        fields.eventType,
        fields.eventAction,
        fields.eventDate,
        fields.responsible,
        fields.planDate,
        fields.workStatus,
        fields.resultStatus,
        fields.noresultReason,
        fields.failReason,
        fields.crm,
        fields.crmCompany,
        fields.crmContact,
        fields.tags,
        fields.clientType,
    ]
        .filter((field): field is KpiListField => !!field)
        .map(field => field.filterKey);
    return ['ID', ...new Set(props)];
}
