import {
    EventTagDefinition,
    pickSaleSource,
    SaleSourcePick,
} from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import { PBX_SALES_EVENT_FIELD_CODES } from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-sales-event-field.type';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';

/**
 * Источник продажи (решение владельца 21.12.2026) — ЕДИНАЯ точка правил.
 *
 * Источник — запись каталога `event_tags` с группой `sale_source`; менеджер
 * выбирает ровно один при отчёте о продаже, код едет в `report.tags`. Код
 * пишется в ДВА места, и оба берут его отсюда:
 *  - финальная запись KPI / «ОП История» «Продажа» (`tags`) — только она,
 *    не запись звонка и не план (иначе «Продажа, в т. ч. …» посчитала бы
 *    источник дважды);
 *  - поле основной сделки `op_sale_source` (строка с КОДОМ) — его читают
 *    «Финансы → Продажи».
 * «Изменить признаки» правит оба места этими же функциями.
 */

/** Что нужно от контекста отчёта, чтобы найти источник. */
export interface SaleSourceReportInput {
    readonly isSuccessSale: boolean;
    readonly dto: { readonly report?: { readonly tags?: string[] } };
    readonly kpiSigns: { readonly tagCatalog: readonly EventTagDefinition[] };
}

const NO_SALE_SOURCE: SaleSourcePick = { code: null, dropped: [] };

/**
 * Источник продажи отчёта: только у продажи; из отмеченных — первый по
 * порядку каталога ({@link pickSaleSource}). Не продажа — источника нет.
 */
export function reportSaleSource(ctx: SaleSourceReportInput): SaleSourcePick {
    if (!ctx.isSuccessSale) return NO_SALE_SOURCE;
    return pickSaleSource(ctx.dto.report?.tags, ctx.kpiSigns.tagCatalog);
}

/**
 * Имя поля основной сделки «Источник продажи» на портале (`UF_CRM_…`);
 * поле не установлено — пустая строка.
 */
export function saleSourceDealFieldId(portal: PortalModel): string {
    return portal.getDealFieldBitrixIdByCode(
        PBX_SALES_EVENT_FIELD_CODES.op_sale_source,
    );
}

/**
 * Поля сделки для записи источника: `{ UF_…: код }`. Пустой код — очистка
 * поля (снятый источник при правке). Поля нет на портале — пусто, запись
 * молча пропускается (как `first_pay_date`).
 */
export function saleSourceDealFields(
    portal: PortalModel,
    code: string,
): Record<string, string> {
    const fieldId = saleSourceDealFieldId(portal);
    return fieldId ? { [fieldId]: code } : {};
}
