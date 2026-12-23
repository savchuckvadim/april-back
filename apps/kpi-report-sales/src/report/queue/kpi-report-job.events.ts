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
 * `dataAsOf` и `pending`. Планы по дням (флаг задачи `plansByDay`) считаются
 * один раз — к первому событию. Не Injectable: живёт одну задачу.
 */
export class KpiReportJobEvents {
    private planFields: Promise<ReportPlansField> | null = null;

    constructor(
        private readonly job: ReportKpiJob,
        private readonly period: NormalizedReportPeriod,
        private readonly plans: Pick<ReportPlansAttacher, 'attach'>,
    ) {}

    async partial(partial: KpiReportPartialResult): Promise<ReportWsMessage> {
        return {
            event: KPI_REPORT_WS_EVENTS.REPORT_PARTIAL,
            data: {
                ...buildKpiReportPartialPayload(
                    this.job.requestKey,
                    partial,
                    this.period.toIsoInclusive,
                    new Date(),
                ),
                ...(await this.plansField()),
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
        this.planFields ??= this.plans.attach(
            this.job.domain,
            this.job.filters.departament.map(user => user.ID),
            this.period.fromIso,
            this.period.toIsoInclusive,
        );
        return this.planFields;
    }
}
