import type { ReportData } from '../../shared/dto/kpi.dto';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import {
    buildKpiReportPartialPayload,
    buildReportDonePayload,
} from '../cache/report-done-payload.util';
import { KPI_REPORT_WS_EVENTS } from '../constants/report-queue.const';
import type { ReportKpiJob } from '../dto/report-kpi.job.dto';
import type {
    ReportPlansAttacher,
    ReportPlansField,
} from '../services/report-plans.attacher';
import type { ReportWsMessage } from '../services/report-waiters.notifier';
import type { KpiReportPartialResult } from '../types/kpi-report-partial.type';

/**
 * События WS одной задачи KPI-отчёта: промежуточный ответ
 * (`kpi-report:partial`) и итог (`kpi-report:done`) — одно и то же тело
 * (данные, generatedAt, closedPeriod, планы), у промежуточного ещё статус,
 * `dataAsOf` и `pending`. generatedAt промежуточного — время записи его
 * конверта (то же отдаёт опрос), итога — время отправки.
 *
 * Планы по дням (флаг задачи `plansByDay`): промежуточные ответы берут
 * одни на всех (считаются к первому), итог считает заново — как ответ
 * опроса со статусом ready: правка нормы во время расчёта попадает в итог,
 * а сбой расчёта планов на промежуточном не оставляет итог без планов.
 * Не Injectable: живёт одну задачу.
 */
export class KpiReportJobEvents {
    private partialPlans: Promise<ReportPlansField> | null = null;

    constructor(
        private readonly job: ReportKpiJob,
        private readonly period: NormalizedReportPeriod,
        private readonly plans: Pick<ReportPlansAttacher, 'attach'>,
    ) {}

    async partial(
        partial: KpiReportPartialResult,
        generatedAt: Date,
    ): Promise<ReportWsMessage> {
        this.partialPlans ??= this.plansField();
        return {
            event: KPI_REPORT_WS_EVENTS.REPORT_PARTIAL,
            data: {
                ...buildKpiReportPartialPayload(
                    this.job.requestKey,
                    partial,
                    this.period.toIsoInclusive,
                    generatedAt,
                ),
                ...(await this.partialPlans),
            },
        };
    }

    async done(report: ReportData[]): Promise<ReportWsMessage> {
        return {
            event: KPI_REPORT_WS_EVENTS.REPORT_DONE,
            data: {
                ...buildReportDonePayload(
                    this.job.requestKey,
                    report,
                    this.period.toIsoInclusive,
                    new Date(),
                ),
                ...(await this.plansField()),
            },
        };
    }

    private plansField(): Promise<ReportPlansField> {
        if (this.job.plansByDay !== true) return Promise.resolve({});
        return this.plans.attach(
            this.job.domain,
            this.job.filters.departament.map(user => user.ID),
            this.period.fromIso,
            this.period.toIsoInclusive,
        );
    }
}
