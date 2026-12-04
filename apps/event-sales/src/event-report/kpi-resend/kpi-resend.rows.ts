import { KPI_RESEND_ROW_ACTION, KpiResendRow } from '@lib/event-report-flow';
import {
    EEventReportFlowStrategy,
    EventReportContext,
} from '../services/context/event-report.context';
import { DealFlowResult } from '../services/deal/event-report-deal-flow.service';
import { EEventReportEntityType } from '../services/init/event-report-init.types';
import { EventReportKpiPayloadBuilder } from '../services/kpi-list/event-report-kpi-payload.builder';
import {
    KpiListRowPlanner,
    KpiListRowPlan,
    KpiListRowsPlan,
} from '../../shared/kpi-list-flow/services/kpi-list-row.planner';
import { hasBatchRef } from '../../shared/bitrix/resolve-batch-refs.util';

/**
 * Строки отчёта для «Дослать KPI»: тот же сборщик, что у отчёта
 * (EventReportKpiPayloadBuilder), те же списки и поля, коды — от операции.
 */
export const planKpiResendRows = (
    ctx: EventReportContext,
    deals: DealFlowResult,
    operationId: string,
): KpiListRowsPlan => {
    const payloads = new EventReportKpiPayloadBuilder(
        ctx.portal,
        ctx,
        deals,
    ).buildAll();
    // Ссылка на сделку, которую создаёт пачка отчёта, здесь невозможна
    // (сделки не создаются) — но такая строка без номера сделки была бы
    // мусором, поэтому страховка: пропуск со словами.
    const usable = payloads.filter(
        payload => !(payload.dedup && hasBatchRef(payload.dedup.key)),
    );
    const plan = new KpiListRowPlanner(ctx.portal).rows(
        usable,
        ctx.entityId,
        operationId,
    );
    const skipped = payloads.length - usable.length;
    return skipped
        ? {
              rows: plan.rows,
              warnings: [
                  ...plan.warnings,
                  `Пропущено строк без номера сделки: ${skipped}`,
              ],
          }
        : plan;
};

/** Предупреждения о контексте: основной сделки нет — строки без `D_`. */
export const kpiResendContextWarnings = (
    ctx: EventReportContext,
    deals: DealFlowResult,
): string[] =>
    !deals.baseDealId && ctx.strategy !== EEventReportFlowStrategy.LEAD_ONLY
        ? [
              'Основная сделка клиента не найдена — строки запишутся без ' +
                  'привязки к сделке (D_). Сделки «Дослать KPI» не создаёт.',
          ]
        : [];

/**
 * Привязка, по которой ищутся строки рядом по времени: компания, без неё —
 * сделка, без неё — лид. null — клиента в отчёте нет.
 */
export const kpiResendLink = (
    ctx: EventReportContext,
    deals: DealFlowResult,
): string | null => {
    const companyId =
        ctx.entityType === EEventReportEntityType.COMPANY
            ? ctx.entityId
            : Number(ctx.company?.ID) || null;
    if (companyId) return `CO_${companyId}`;
    const dealId =
        deals.baseDealId ??
        (ctx.entityType === EEventReportEntityType.DEAL ? ctx.entityId : null);
    if (dealId) return `D_${dealId}`;
    const leadId =
        ctx.entityType === EEventReportEntityType.LEAD
            ? ctx.entityId
            : Number(ctx.lead?.ID) || null;
    return leadId ? `L_${leadId}` : null;
};

/** Строка для ответа: что в ней и есть ли уже элемент с этим кодом. */
export const kpiResendRowOf = (
    planned: KpiListRowPlan,
    existingId: number | null,
): KpiResendRow => ({
    list: planned.listType,
    scenario: planned.payload.scenario ?? null,
    name: planned.payload.name,
    eventDate: planned.payload.values.event_date ?? null,
    code: planned.code,
    action: existingId
        ? KPI_RESEND_ROW_ACTION.exists
        : KPI_RESEND_ROW_ACTION.add,
    elementId: existingId,
    error: null,
});
