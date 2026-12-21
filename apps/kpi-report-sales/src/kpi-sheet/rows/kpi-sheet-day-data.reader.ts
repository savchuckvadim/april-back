import { Injectable } from '@nestjs/common';
import {
    KPI_DAY_VALUE_CODE,
    KpiCallFactRepository,
    KpiDayValueRepository,
    KpiEventFactRepository,
    type KpiCallCounts,
    type KpiDayValuesByDay,
    type KpiEventFactRecord,
} from '@lib/kpi-day-store';
import type { PlanPeriodResult } from '../../plans/by-day/domain/plan-days.types';
import { PlanPeriodService } from '../../plans/by-day/services/plan-period.service';
import { dueActionCodes } from '../../day-store/lib/stored-report.util';
import type { KpiSheetPortalContext } from './kpi-sheet-context.reader';

/** Данные хранилища за дни записи. */
export interface KpiSheetFacts {
    /** Записи по дню события. */
    events: Map<string, KpiEventFactRecord[]>;
    /** Записи «план/перенос» по дню следующей коммуникации. */
    planned: Map<string, KpiEventFactRecord[]>;
    /** Звонки по дням (только готовые дни телефонии): сотрудник → суммы. */
    calls: Map<string, Map<number, KpiCallCounts>>;
    /** Снимки «Просрочено на конец дня». */
    overdue: KpiDayValuesByDay;
    /** Планы по дням; планов нет — null. */
    plans: PlanPeriodResult | null;
    /**
     * Сотрудники вне ростера — только ответственные записей «ОП KPI» в эти
     * дни (уволенные и переведённые продавцы); звонки остальных сотрудников
     * портала (поддержка, бухгалтерия) строк не дают.
     */
    extraUserIds: number[];
}

/** Какие дни читать: записи, телефония, «К исполнению». */
export interface KpiSheetFactDays {
    days: readonly string[];
    callDays: readonly string[];
    dueDays: readonly string[];
}

const rangeOf = (days: readonly string[]): { from: string; to: string } => {
    const sorted = [...days].sort();
    return { from: sorted[0], to: sorted[sorted.length - 1] };
};

function groupBy(
    records: readonly KpiEventFactRecord[],
    dayOf: (record: KpiEventFactRecord) => string | null,
): Map<string, KpiEventFactRecord[]> {
    const result = new Map<string, KpiEventFactRecord[]>();
    for (const record of records) {
        const day = dayOf(record);
        if (day === null) continue;
        const list = result.get(day);
        if (list) list.push(record);
        else result.set(day, [record]);
    }
    return result;
}

/**
 * Чтение хранилища за дни листа — только база (и план из
 * `PlanPeriodService`): ответственные записей дней (уволенные и
 * переведённые продавцы), записи по дню события, «К исполнению» по дню
 * плана, звонки ростера и этих людей по дням, снимки просрочек, планы. Запросы — по одному, без
 * параллели.
 */
@Injectable()
export class KpiSheetDayDataReader {
    constructor(
        private readonly facts: KpiEventFactRepository,
        private readonly callFacts: KpiCallFactRepository,
        private readonly values: KpiDayValueRepository,
        private readonly periods: PlanPeriodService,
    ) {}

    async read(
        ctx: KpiSheetPortalContext,
        input: KpiSheetFactDays,
    ): Promise<KpiSheetFacts> {
        const { portalId } = ctx;
        const { from, to } = rangeOf(input.days);
        const roster = new Set(ctx.roster.map(user => Number(user.ID)));
        const extraUserIds = (
            await this.facts.responsibleIdsOfDays(portalId, from, to)
        ).filter(id => !roster.has(id));
        const userIds = [...roster, ...extraUserIds];
        const query = { portalId, from, to, responsibleIds: userIds };
        const events = await this.facts.findByEventDays(query);
        const planned =
            input.dueDays.length && ctx.plan.dueColumns.length
                ? await this.facts.findByPlanDays(
                      { ...query, ...rangeOf(input.dueDays) },
                      dueActionCodes(ctx.plan),
                  )
                : [];
        const calls = new Map<string, Map<number, KpiCallCounts>>();
        for (const day of input.callDays) {
            calls.set(
                day,
                await this.callFacts.sumByUsers({
                    portalId,
                    from: day,
                    to: day,
                    userIds,
                }),
            );
        }
        return {
            events: groupBy(events, record => record.eventDay),
            planned: groupBy(planned, record => record.planDay),
            calls,
            overdue: await this.values.findRange(
                portalId,
                from,
                to,
                KPI_DAY_VALUE_CODE.tasksOpenOverdueEod,
                userIds,
            ),
            plans:
                ctx.plansByDay && ctx.planCodes.length
                    ? await this.periods.calculate(ctx.domain, {
                          userIds,
                          from,
                          to,
                          codes: ctx.planCodes,
                          byDay: true,
                      })
                    : null,
            extraUserIds,
        };
    }
}
