import { Injectable } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    EventReportJournalEntry,
    KPI_RESEND_MODE,
    KPI_RESEND_ROW_ACTION,
    KpiResendMode,
    KpiResendNearbyRow,
    KpiResendResult,
    KpiResendRow,
} from '@lib/event-report-flow';
import { KpiListElementLookup } from '../../shared/kpi-list-flow/services/kpi-list-element.lookup';
import { KpiListNearbyReader } from '../../shared/kpi-list-flow/services/kpi-list-nearby.reader';
import { KpiListRowPlan } from '../../shared/kpi-list-flow/services/kpi-list-row.planner';
import { KpiResendContextLoader } from './kpi-resend.context-loader';
import { KPI_RESEND_MESSAGE, KpiResendError } from './kpi-resend.error';
import {
    kpiResendContextWarnings,
    kpiResendLink,
    kpiResendRowOf,
    planKpiResendRows,
} from './kpi-resend.rows';
import { KpiResendWriter } from './kpi-resend.writer';

/**
 * Окно поиска строк рядом по времени: строки отчёта пишутся с шагом в
 * секунды от момента события, а запись могла пройти позже начала попытки.
 */
const NEARBY_WINDOW_MS = 10 * 60 * 1000;

interface PlannedRow {
    plan: KpiListRowPlan;
    row: KpiResendRow;
}

/**
 * «Дослать KPI» по журналу отчёта: ТОЛЬКО строки «ОП KPI» и «ОП История»
 * — задача, сделки, комментарии и лента не трогаются.
 *
 *  - предпросмотр — строгое чтение контекста, сборка строк, проверка
 *    кодов и строки по той же привязке ±10 минут; в Битрикс не пишет;
 *  - запись — то же без поиска соседей и одна строгая пачка `add` только
 *    для строк, кода которых в списке ещё нет: второе нажатие строки не
 *    задваивает.
 */
@Injectable()
export class EventReportKpiResendUseCase {
    constructor(private readonly loader: KpiResendContextLoader) {}

    async run(
        entry: EventReportJournalEntry,
        mode: KpiResendMode,
    ): Promise<KpiResendResult> {
        const { bitrix, portal, ctx, deals, eventAt } =
            await this.loader.load(entry);
        const plan = planKpiResendRows(ctx, deals, entry.operationId);
        const warnings = [
            ...kpiResendContextWarnings(ctx, deals),
            ...plan.warnings,
        ];
        const lookup = new KpiListElementLookup(bitrix);
        const rows: PlannedRow[] = [];
        for (const planned of plan.rows) {
            const existingId = await lookup.findIdByCode(
                planned.list,
                planned.code,
            );
            rows.push({
                plan: planned,
                row: kpiResendRowOf(planned, existingId),
            });
        }
        const link = kpiResendLink(ctx, deals);
        if (mode === KPI_RESEND_MODE.preview) {
            const nearby = link
                ? await this.nearby(bitrix, portal, link, eventAt)
                : [];
            return this.result(mode, eventAt, link, rows, nearby, warnings);
        }
        await this.write(bitrix, rows);
        return this.result(mode, eventAt, link, rows, [], warnings);
    }

    /** Строки, которых ещё нет, — одной строгой пачкой; итог в строках. */
    private async write(
        bitrix: BitrixService,
        rows: PlannedRow[],
    ): Promise<void> {
        const toAdd = rows.filter(
            ({ row }) => row.action === KPI_RESEND_ROW_ACTION.add,
        );
        const outcomes = await new KpiResendWriter(bitrix).add(
            toAdd.map(({ plan }) => plan),
        );
        toAdd.forEach(({ row }, index) => {
            const outcome = outcomes[index];
            row.elementId = outcome?.elementId ?? null;
            row.error = outcome?.error ?? null;
            row.action = row.elementId
                ? KPI_RESEND_ROW_ACTION.written
                : KPI_RESEND_ROW_ACTION.rejected;
        });
    }

    private async nearby(
        bitrix: BitrixService,
        portal: PortalModel,
        link: string,
        eventAt: Date,
    ): Promise<KpiResendNearbyRow[]> {
        try {
            const rows = await new KpiListNearbyReader(bitrix, portal).find(
                link,
                eventAt,
                NEARBY_WINDOW_MS,
            );
            return rows.map(row => ({
                list: row.listType,
                elementId: row.elementId,
                name: row.name,
                eventDate: row.eventDate,
                code: row.code,
            }));
        } catch (error) {
            throw new KpiResendError(
                KPI_RESEND_MESSAGE.nearby,
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    private result(
        mode: KpiResendMode,
        eventAt: Date,
        link: string | null,
        planned: PlannedRow[],
        nearby: KpiResendNearbyRow[],
        warnings: string[],
    ): KpiResendResult {
        const rows = planned.map(({ row }) => row);
        const count = (action: KpiResendRow['action']): number =>
            rows.filter(row => row.action === action).length;
        return {
            mode,
            eventAt: eventAt.toISOString(),
            link,
            rows,
            toWrite:
                mode === KPI_RESEND_MODE.preview
                    ? count(KPI_RESEND_ROW_ACTION.add)
                    : count(KPI_RESEND_ROW_ACTION.written),
            existing: count(KPI_RESEND_ROW_ACTION.exists),
            nearby,
            warnings,
        };
    }
}
