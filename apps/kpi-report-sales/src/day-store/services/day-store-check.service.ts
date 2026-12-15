import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { SALES_LIST_CODES } from '@lib/portal-lib/pbx/pbx-sales-list-reader/type/sales-list-record.type';
import {
    KPI_DAY_SYNC_SOURCE,
    KpiDaySyncRepository,
    KpiDayStorePortalResolver,
    KpiEventFactRepository,
    shiftIsoDay,
} from '@lib/kpi-day-store';
import {
    buildReportColumnsPlan,
    type ReportColumnsPlan,
} from '../../report/lib/report-columns-plan.util';
import { REPORT_DUE_INNER_CODES } from '../../report/lib/report-due.util';
import { resolveReportViewOptions } from '../../report/lib/report-view-options';
import {
    DAY_STORE_CHECK_DUE_HISTORY_DAYS,
    DAY_STORE_CHECK_LOG_TAG,
} from '../constants/day-store.const';
import type { DayStoreCheckJob } from '../lib/day-store-check-job.type';
import { portalToday } from '../lib/day-store-clock.util';
import { unreadyDays } from '../lib/day-store-readiness.util';
import {
    compareReportCounts,
    formatCheckLine,
    skipNotes,
    toCheckResult,
    toReportCounts,
    type DayStoreComparison,
    type DayStoreReportCounts,
} from '../lib/day-store-report-counts.util';
import { buildStoredReport, dueActionCodes } from '../lib/stored-report.util';

/** Что сверять: данные джобы сверки (или ночной самопроверки). */
export type DayStoreCheckInput = Omit<DayStoreCheckJob, 'kind'>;

/** Как сверять: писать ли итог периода в один день в строку дня. */
export interface DayStoreCheckOptions {
    /** Только ночная самопроверка пишет checkResult дня. */
    writeCheckResult: boolean;
}

/**
 * Сверка отчёта из Битрикса со счётом из хранилища — только по
 * достоверным периодам: период целиком до вчера и каждый его день
 * «готов» (полная загрузка без ошибки, начатая после конца дня). «К
 * исполнению» сверяется, только если готовы и 90 дней до начала периода
 * (записи плана делаются заранее), иначе эти колонки исключаются с
 * пояснением. Неполные ячейки старого отчёта не сравниваются. Итог —
 * строкой в журнал; у периода ровно в один день — ещё и в состояние дня,
 * но только у ночной самопроверки. check никогда не бросает.
 */
@Injectable()
export class DayStoreCheckService {
    private readonly logger = new Logger(DayStoreCheckService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly facts: KpiEventFactRepository,
        private readonly syncs: KpiDaySyncRepository,
    ) {}

    async check(
        input: DayStoreCheckInput,
        now: Date = new Date(),
        options: DayStoreCheckOptions = { writeCheckResult: false },
    ): Promise<DayStoreComparison | null> {
        try {
            return await this.checkOrThrow(input, now, options);
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.warn(
                `${DAY_STORE_CHECK_LOG_TAG} ${input.domain}: сверка не выполнена — ${message}`,
            );
            return null;
        }
    }

    /** Дни периода, не готовые к сверке (до старого счёта — не считать впустую). */
    async unreadyDaysOf(
        domain: string,
        from: string,
        to: string,
    ): Promise<string[]> {
        const portalId = await this.portals.requirePortalId(domain);
        const states = await this.syncs.listRange(
            portalId,
            from,
            to,
            KPI_DAY_SYNC_SOURCE.events,
        );
        return unreadyDays(domain, states, from, to);
    }

    /**
     * То же, что check, но ошибка не глотается: ночная самопроверка
     * считает упавшие периоды. Пропуск (не готово, сегодня) — null.
     */
    async checkOrThrow(
        input: DayStoreCheckInput,
        now: Date,
        options: DayStoreCheckOptions,
    ): Promise<DayStoreComparison | null> {
        const { domain, from, to } = input;
        const range = { from, to };
        const skipLine = (reason: string): null => {
            this.logger.log(
                `${DAY_STORE_CHECK_LOG_TAG} ${domain} ${from}…${to}: ${reason} — сверка пропущена`,
            );
            return null;
        };
        if (to >= portalToday(domain, now)) {
            return skipLine('период задевает сегодня');
        }
        const portalId = await this.portals.requirePortalId(domain);
        const historyFrom = shiftIsoDay(
            from,
            -DAY_STORE_CHECK_DUE_HISTORY_DAYS,
        );
        const states = await this.syncs.listRange(
            portalId,
            historyFrom,
            to,
            KPI_DAY_SYNC_SOURCE.events,
        );
        const unready = unreadyDays(domain, states, from, to);
        if (unready.length) {
            return skipLine(
                `не готово дней ${unready.length} (${unready.slice(0, 3).join(', ')})`,
            );
        }
        const dueReady =
            unreadyDays(domain, states, historyFrom, shiftIsoDay(from, -1))
                .length === 0;
        const plan = await this.planOf(input);
        const notes =
            dueReady || !plan.dueColumns.length
                ? []
                : [
                      `«К исполнению» не сверялось: нет готовых дней за ` +
                          `${DAY_STORE_CHECK_DUE_HISTORY_DAYS} дней до периода`,
                  ];
        const stored = await this.storedCounts(input, plan, portalId, dueReady);
        const comparison = compareReportCounts(input.baseline, stored, {
            cells: new Set(input.truncated),
            columns: new Set<string>(dueReady ? [] : REPORT_DUE_INNER_CODES),
        });
        const allNotes = skipNotes(comparison, notes);
        const line = formatCheckLine(domain, range, comparison, allNotes);
        if (comparison.mismatched) this.logger.warn(line);
        else this.logger.log(line);
        if (options.writeCheckResult && from === to) {
            await this.syncs.setCheckResult(
                portalId,
                from,
                KPI_DAY_SYNC_SOURCE.events,
                toCheckResult(comparison, range, allNotes, now),
            );
        }
        return comparison;
    }

    /** Колонки отчёта по полям списка портала и виду отчёта джобы. */
    private async planOf(
        input: DayStoreCheckInput,
    ): Promise<ReportColumnsPlan> {
        const { PortalModel } = await this.pbx.init(input.domain);
        return buildReportColumnsPlan(
            PortalModel.getListByCode(SALES_LIST_CODES.kpi)?.bitrixfields,
            resolveReportViewOptions(input.view),
        );
    }

    /** Тот же отчёт из хранилища → компактные счётчики. */
    private async storedCounts(
        input: DayStoreCheckInput,
        plan: ReportColumnsPlan,
        portalId: bigint,
        dueReady: boolean,
    ): Promise<DayStoreReportCounts> {
        const query = {
            portalId,
            from: input.from,
            to: input.to,
            responsibleIds: input.userIds.map(id => Number(id)),
        };
        const [events, planned] = await Promise.all([
            this.facts.findByEventDays(query),
            dueReady && plan.dueColumns.length
                ? this.facts.findByPlanDays(query, dueActionCodes(plan))
                : Promise.resolve([]),
        ]);
        return toReportCounts(
            buildStoredReport(input.userIds, plan, { events, planned }),
        );
    }
}
