import { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { SALES_LIST_CODES } from '@lib/portal-lib/pbx/pbx-sales-list-reader/type/sales-list-record.type';
import { KpiEventPayload } from '../type/kpi-event-payload.type';

/**
 * Списки отчётности ОП портала: «ОП KPI» и «ОП История» — те, что
 * настроены. Порядок постоянный: сначала KPI, потом история.
 */
export const collectSalesKpiLists = (portal: PortalModel): IPBXList[] => {
    const lists: IPBXList[] = [];
    const kpi = portal.getListByCode(SALES_LIST_CODES.kpi);
    const history = portal.getListByCode(SALES_LIST_CODES.history);
    if (kpi) lists.push(kpi);
    if (history) lists.push(history);
    return lists;
};

/**
 * Payload для КОНКРЕТНОГО списка: history получает поверх `items` мерж
 * `historyItems` (типы, которые в сводке KPI считаются общим кодом, а в
 * ленте истории видны своим — refine). KPI-список берёт payload как есть.
 */
export const payloadForList = (
    payload: KpiEventPayload,
    list: IPBXList,
): KpiEventPayload => {
    if (list.type !== 'history' || !payload.historyItems) return payload;
    return {
        ...payload,
        items: { ...payload.items, ...payload.historyItems },
    };
};

/** Установлен ли на портале item event_type, который несёт payload. */
export const eventTypeItemInstalled = (
    list: IPBXList,
    payload: KpiEventPayload,
): boolean => {
    const itemCode = payload.items.event_type;
    if (!itemCode) return false;
    const field = list.bitrixfields?.find(
        f => f.code === `${list.group}_${list.type}_event_type`,
    );
    return !!field?.items?.some(item => item.code === itemCode);
};

/**
 * Писабельный ключ crm-поля строки; нет на списке — null.
 * Резолв зеркалит KpiEventItemModel.findListField: полный код поля —
 * `{group}_{type}_crm` (sales_kpi_crm / sales_history_crm), ключ
 * записи — `bitrixCamelId`.
 */
export const kpiListCrmFieldId = (list: IPBXList): string | null => {
    const fullCode = `${list.group}_${list.type}_crm`;
    const field = list.bitrixfields?.find(
        candidate => candidate.code === fullCode,
    );
    return field?.bitrixCamelId ? String(field.bitrixCamelId) : null;
};

/** Предупреждение «item event_type не установлен» — общий текст для журнала. */
export const eventTypeItemMissingText = (
    list: IPBXList,
    payload: KpiEventPayload,
): string =>
    `item event_type="${payload.items.event_type ?? '—'}" не установлен ` +
    `в списке ${list.type} — запись «${payload.name}» пропущена ` +
    `(нужен install items KPI-списка)`;
