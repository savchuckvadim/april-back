import type { DayStoreEventsQuery } from '../../day-store/report-source/day-store-report.source';
import {
    dueActionCodes,
    storedReportCounts,
    type StoredReportFacts,
} from '../../day-store/lib/stored-report.util';
import type { ReportData } from '../../shared/dto/kpi.dto';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import type { BXUserDto } from '../dto/kpi-report-request.dto';
import type { ReportColumnsPlan } from '../lib/report-columns-plan.util';
import { buildReportRow } from '../lib/report-row.util';

/** Источник чисел из хранилища показателей по дням (DayStoreReportSource). */
export interface KpiReportStorePort {
    isOn(domain: string): Promise<boolean>;
    eventFacts(query: DayStoreEventsQuery): Promise<StoredReportFacts | null>;
}

/** Что считать: портал, сотрудники, период, колонки, «Пересчитать». */
export interface KpiReportFromStoreInput {
    domain: string;
    departament: readonly BXUserDto[];
    period: NormalizedReportPeriod;
    plan: ReportColumnsPlan;
    now: Date;
    forceRefresh: boolean;
    /** «Просрочено (задачи)» — по-прежнему живой запрос в Битрикс. */
    tasksOverdue: () => Promise<ReadonlyMap<string, number>>;
}

/**
 * KPI-отчёт из хранилища (режим `on`): та же строка `buildReportRow` по
 * тем же колонкам, числа — из строк хранилища (`storedReportCounts`),
 * «Просрочено (задачи)» — живьём. Хранилищу нельзя верить — null (отчёт
 * считается из Битрикса). Не @Injectable.
 */
export class KpiReportFromStore {
    constructor(private readonly store: KpiReportStorePort) {}

    async build(input: KpiReportFromStoreInput): Promise<ReportData[] | null> {
        const { plan, period } = input;
        const facts = await this.store.eventFacts({
            domain: input.domain,
            from: period.fromIso,
            to: period.toIsoInclusive,
            userIds: input.departament.map(user => user.ID),
            dueActionCodes: plan.dueColumns.length
                ? dueActionCodes(plan)
                : null,
            forceRefresh: input.forceRefresh,
            now: input.now,
        });
        if (!facts) return null;
        const overdue = await input.tasksOverdue();
        const countsOf = storedReportCounts(plan, facts);
        return input.departament.map(user =>
            buildReportRow(user, plan.columns, {
                ...countsOf(user.ID),
                tasksOverdueCount: () => overdue.get(String(user.ID)) ?? 0,
            }),
        );
    }
}
