import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { emptyKpiCallCounts } from '@lib/kpi-day-store';
import {
    KPI_SHEET_ERROR,
    type KpiSheetErrorCode,
    type KpiSheetRow,
    type KpiSheetTable,
} from '@lib/kpi-sheet';
import type { PlanIndicatorCode } from '../../plans/constants/plan-indicators.const';
import type { PlanPeriodResult } from '../../plans/by-day/domain/plan-days.types';
import { storedReportCounts } from '../../day-store/lib/stored-report.util';
import { buildReportRow } from '../../report/lib/report-row.util';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import { kpiSheetUnnamedUser } from '../constants/kpi-sheet-app.const';
import { kpiSheetCells } from './kpi-sheet-cells.util';
import {
    KpiSheetContextReader,
    type KpiSheetPortalContext,
} from './kpi-sheet-context.reader';
import {
    KpiSheetDayDataReader,
    type KpiSheetFacts,
} from './kpi-sheet-day-data.reader';
import {
    KpiSheetReadinessService,
    type KpiSheetDayReadiness,
    type KpiSheetReadinessOptions,
    type KpiSheetTopUpRetry,
} from './kpi-sheet-readiness.service';
import { KpiSheetUserNamesReader } from './kpi-sheet-user-names.reader';

/** Итог дня: сколько строк собрано или почему день пропущен. */
export type KpiSheetDayOutcome =
    | { ok: true; rows: number }
    | { ok: false; error: KpiSheetErrorCode };

/** Строки записи и итог по дням. */
export interface KpiSheetBuild {
    table: KpiSheetTable;
    days: Map<string, KpiSheetDayOutcome>;
    /** Дочитка не удалась — эти дни повторить джобой; нет — null. */
    retry: KpiSheetTopUpRetry | null;
}

/** «Имя Фамилия»; пусто — «Сотрудник <id>» (без «undefined»). */
export function kpiSheetUserName(user: BXUserDto): string {
    const name = [user.NAME, user.LAST_NAME]
        .map(part => (part ?? '').trim())
        .filter(Boolean)
        .join(' ');
    return name || kpiSheetUnnamedUser(Number(user.ID));
}

/** План сотрудника на день по показателю: нет плана — null. */
function plansOfDay(
    plans: PlanPeriodResult | null,
    userId: number,
    day: string,
): Map<PlanIndicatorCode, number | null> {
    const values = plans?.users.find(user => user.userId === userId)?.values;
    return new Map(
        (values ?? []).map(value => [
            value.code,
            value.days?.find(item => item.day === day)?.plan ?? null,
        ]),
    );
}

/** Кто работал в день вне ростера: ответственные записей дня. */
function activeExtras(facts: KpiSheetFacts, day: string): Set<number> {
    const extras = new Set(facts.extraUserIds);
    const active = new Set<number>();
    for (const record of facts.events.get(day) ?? []) {
        if (record.responsibleId !== null && extras.has(record.responsibleId)) {
            active.add(record.responsibleId);
        }
    }
    return active;
}

/**
 * Строки листа «день × сотрудник» из хранилища показателей — те же числа,
 * что у отчёта: `buildReportRow` по колонкам отчёта портала и
 * `storedReportCounts` за ОДИН день, звонки и эфир — из телефонии дня,
 * планы — из планов по дням, «Просрочено на конец дня» — снимок. В
 * Битрикс ради чисел не ходим: день не готов — пропуск с причиной.
 * Сотрудники — ростер отделов продаж и те, кто работал в день вне его
 * (имена — user.get, только если такие есть).
 */
@Injectable()
export class KpiSheetDayRowsBuilder {
    private readonly logger = new Logger(KpiSheetDayRowsBuilder.name);

    constructor(
        private readonly contexts: KpiSheetContextReader,
        private readonly readiness: KpiSheetReadinessService,
        private readonly data: KpiSheetDayDataReader,
        private readonly pbx: PBXService,
    ) {}

    async build(
        domain: string,
        days: readonly string[],
        today: string,
        now: Date,
        options: KpiSheetReadinessOptions,
    ): Promise<KpiSheetBuild> {
        const ctx = await this.contexts.read(domain);
        const outcomes = new Map<string, KpiSheetDayOutcome>();
        const empty: KpiSheetBuild = {
            table: { columns: ctx.columns, rows: [] },
            days: outcomes,
            retry: null,
        };
        if (!ctx.storeEnabled) {
            for (const day of days) {
                outcomes.set(day, {
                    ok: false,
                    error: KPI_SHEET_ERROR.storeOff,
                });
            }
            return empty;
        }
        const { days: ready, retry } = await this.readiness.check(
            domain,
            ctx.portalId,
            days,
            today,
            now,
            options,
        );
        const readyDays = days.filter(day => ready.get(day)?.events);
        for (const day of days) {
            const readiness = ready.get(day);
            if (!readiness?.events) {
                outcomes.set(day, {
                    ok: false,
                    error: readiness?.notReady ?? KPI_SHEET_ERROR.dayNotReady,
                });
            }
        }
        if (!readyDays.length) return { ...empty, retry };
        const facts = await this.data.read(ctx, {
            days: readyDays,
            callDays: readyDays.filter(day => ready.get(day)?.calls),
            dueDays: readyDays.filter(day => ready.get(day)?.dueReady),
        });
        const users = await this.usersOf(ctx, facts);
        const rows: KpiSheetRow[] = [];
        for (const day of readyDays) {
            const dayRows = this.dayRows(
                ctx,
                facts,
                users,
                day,
                ready.get(day),
            );
            rows.push(...dayRows);
            outcomes.set(day, { ok: true, rows: dayRows.length });
        }
        return {
            table: { columns: ctx.columns, rows },
            days: outcomes,
            retry,
        };
    }

    /** Ростер и сотрудники вне его (имена — из Битрикса, если есть такие). */
    private async usersOf(
        ctx: KpiSheetPortalContext,
        facts: KpiSheetFacts,
    ): Promise<Map<number, BXUserDto>> {
        const users = new Map(ctx.roster.map(user => [Number(user.ID), user]));
        if (!facts.extraUserIds.length) return users;
        const { bitrix } = await this.pbx.init(ctx.domain);
        const named = await new KpiSheetUserNamesReader(
            bitrix,
            this.logger,
        ).users(facts.extraUserIds);
        for (const userId of facts.extraUserIds) {
            users.set(
                userId,
                named.get(userId) ?? {
                    ID: String(userId),
                    NAME: '',
                    LAST_NAME: '',
                },
            );
        }
        return users;
    }

    private dayRows(
        ctx: KpiSheetPortalContext,
        facts: KpiSheetFacts,
        users: ReadonlyMap<number, BXUserDto>,
        day: string,
        readiness: KpiSheetDayReadiness | undefined,
    ): KpiSheetRow[] {
        const dueReady = readiness?.dueReady === true;
        const countsOf = storedReportCounts(ctx.plan, {
            events: facts.events.get(day) ?? [],
            planned: dueReady ? (facts.planned.get(day) ?? []) : [],
        });
        const extras = activeExtras(facts, day);
        const dayUsers = [...users.values()].filter(
            user =>
                !facts.extraUserIds.includes(Number(user.ID)) ||
                extras.has(Number(user.ID)),
        );
        const dayCalls = facts.calls.get(day);
        return dayUsers.map(user => {
            const userId = Number(user.ID);
            const kpi = new Map<string, number>();
            for (const cell of buildReportRow(
                user,
                ctx.plan.columns,
                countsOf(user.ID),
            ).kpi) {
                if (!kpi.has(cell.id)) kpi.set(cell.id, cell.count);
            }
            return {
                day,
                userId,
                userName: kpiSheetUserName(user),
                cells: kpiSheetCells(ctx.columns, {
                    kpi,
                    dueReady,
                    calls: dayCalls
                        ? (dayCalls.get(userId) ?? emptyKpiCallCounts())
                        : null,
                    plans: plansOfDay(facts.plans, userId, day),
                    overdueEod: facts.overdue.get(day)?.get(userId) ?? null,
                }),
            };
        });
    }
}
