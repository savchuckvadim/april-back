import type { BitrixBaseApi } from '@/modules/bitrix';
import type { ReportData } from '../../shared/dto/kpi.dto';
import {
    assertBatchComplete,
    mergeBatchResults,
} from '../../shared/lib/batch-completeness.util';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import { KPI_REPORT_PHASE, timedKpiPhase } from '../../shared/metrics';
import { KPI_REPORT_BATCH_CONTEXT } from '../constants/report-queue.const';
import type { BXUserDto } from '../dto/kpi-report-request.dto';
import {
    addReportBatchCommands,
    reportBatchFields,
    reportCmdKey,
} from '../lib/report-batch-commands.util';
import type { ReportColumnsPlan } from '../lib/report-columns-plan.util';
import type { ReportBatchFields } from '../lib/report-main-filter.util';
import { buildReportRow } from '../lib/report-row.util';
import type { ReportTruncatedCells } from '../lib/report-truncation.util';
import type { KpiReportRequest } from '../types/kpi-report-request.type';
import type { KpiBreakdownCounts } from './kpi-breakdown.calculator';
import type { KpiDueCounts } from './kpi-due.calculator';
import {
    countOf,
    type KpiReportExtrasLoader,
    type KpiTasksOverdueCounts,
} from './kpi-report-extras.loader';

/** Что нужно счёту из Битрикса. */
export interface KpiReportFromBitrixInput {
    api: BitrixBaseApi;
    extras: KpiReportExtrasLoader;
    /** Список «ОП KPI» портала. */
    listId: string;
    departament: BXUserDto[];
    period: NormalizedReportPeriod;
    plan: ReportColumnsPlan;
    /** Ячейки, посчитанные по неполной выборке, — пополняются счётом. */
    truncated: ReportTruncatedCells;
    onPhase?: KpiReportRequest['onPhase'];
}

/**
 * KPI-отчёт из Битрикса: основной батч (сотрудник × действие), затем по
 * очереди на том же инстансе «К исполнению» и подколонки, последними —
 * просрочки по задачам. `due()` — тот же счёт «К исполнению» для пути
 * хранилища (истории до периода нет). НЕ Injectable: живёт один расчёт.
 *
 * Громкие ошибки: strict-батч + assertBatchComplete — пропавшая команда
 * (дроп rate-limiter) роняет расчёт, а не тихо занижает показатели.
 */
export class KpiReportFromBitrix {
    private readonly listKeys: ReportBatchFields;

    constructor(private readonly input: KpiReportFromBitrixInput) {
        this.listKeys = reportBatchFields(input.listId, input.plan.found);
    }

    /** «К исполнению» отдельно от отчёта — со своим замером этапа. */
    due(): Promise<KpiDueCounts> {
        return this.timedExtras(() => this.dueCounts());
    }

    async build(
        tasksOverdue: () => Promise<KpiTasksOverdueCounts>,
    ): Promise<ReportData[]> {
        const { api, departament, period, plan, onPhase } = this.input;
        // Легаси-запрос шлёт в фильтры исходные строки (байт-в-байт как
        // прод), канон — ISO; см. NormalizedReportPeriod.bitrixFrom.
        const expectedKeys = addReportBatchCommands(
            api,
            departament,
            plan.actions,
            plan.reported,
            this.listKeys,
            period,
        );
        const merged = mergeBatchResults(
            await timedKpiPhase(onPhase, KPI_REPORT_PHASE.bitrixBatch, () =>
                api.callBatchWithConcurrency(1, { strict: true }),
            ),
        );
        assertBatchComplete(merged, expectedKeys, KPI_REPORT_BATCH_CONTEXT);

        const { due, breakdowns } = await this.timedExtras(async () => ({
            due: await this.dueCounts(),
            breakdowns: await this.breakdownCounts(),
        }));
        const overdue = await tasksOverdue();

        return departament.map(user =>
            buildReportRow(user, plan.columns, {
                actionCount: action =>
                    Number(merged.totals[reportCmdKey(user.ID, action.code)]) ||
                    0,
                dueCount: innerCode => countOf(due, user.ID, innerCode),
                breakdownCount: innerCode =>
                    countOf(breakdowns, user.ID, innerCode),
                tasksOverdueCount: () => overdue.get(String(user.ID)) ?? 0,
            }),
        );
    }

    private timedExtras<T>(work: () => Promise<T>): Promise<T> {
        return timedKpiPhase(this.input.onPhase, KPI_REPORT_PHASE.extras, work);
    }

    private dueCounts(): Promise<KpiDueCounts> {
        const { extras, departament, period, plan, truncated } = this.input;
        return extras.due(
            departament,
            period,
            plan.dueColumns,
            plan.found,
            this.listKeys,
            {
                actions: plan.eventAction.items ?? [],
                types: plan.eventActionType.items ?? [],
            },
            truncated,
        );
    }

    private breakdownCounts(): Promise<KpiBreakdownCounts> {
        const { extras, departament, period, plan, truncated } = this.input;
        return extras.breakdowns(
            departament,
            period,
            plan.columns,
            plan.found,
            this.listKeys,
            { all: plan.actions, reported: plan.reported },
            truncated,
        );
    }
}
