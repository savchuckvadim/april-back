import {
    EventTagDefinition,
    pickSaleSources,
} from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import { PBX_SALES_EVENT_FIELD_CODES } from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-sales-event-field.type';
import { formatSaleSourceField } from '@lib/shared/lib/deal-finance/sale-source-field';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';

/**
 * Источники продажи (решения владельца 21.12.2026) — ЕДИНАЯ точка правил.
 *
 * Источник — признак каталога `event_tags` с типом `sale`; при отчёте о
 * продаже менеджер выбирает один или несколько, они едут в `sale.sources`
 * (не в `report.tags`: признак с двумя ролями там — признак события).
 * Коды пишутся в ДВА места, и оба берут их отсюда:
 *  - финальная запись KPI / «ОП История» «Продажа» (`tags`) — только она,
 *    не запись звонка, не презентация и не план;
 *  - поле основной сделки `op_sale_source` — коды через запятую (формат —
 *    `@lib/shared` deal-finance, его же читают «Финансы → Продажи»).
 * «Изменить признаки» правит оба места этими же функциями.
 */

/** Что нужно от контекста отчёта, чтобы найти источники. */
export interface SaleSourceReportInput {
    readonly isSuccessSale: boolean;
    readonly dto: { readonly sale?: { readonly sources?: string[] } | null };
    readonly kpiSigns: { readonly tagCatalog: readonly EventTagDefinition[] };
}

/**
 * Источники продажи отчёта: только у продажи; источники каталога из
 * `sale.sources` в порядке каталога. Не продажа — пусто.
 */
export function reportSaleSources(ctx: SaleSourceReportInput): string[] {
    if (!ctx.isSuccessSale) return [];
    return pickSaleSources(ctx.kpiSigns.tagCatalog, ctx.dto.sale?.sources);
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
 * Поля сделки для записи источников: `{ UF_…: 'a,b' }`. Пустой список —
 * '' (очистка поля при правке). Поля нет на портале — пусто, запись молча
 * пропускается (как `first_pay_date`).
 */
export function saleSourceDealFields(
    portal: PortalModel,
    codes: readonly string[],
): Record<string, string> {
    const fieldId = saleSourceDealFieldId(portal);
    return fieldId ? { [fieldId]: formatSaleSourceField(codes) } : {};
}
