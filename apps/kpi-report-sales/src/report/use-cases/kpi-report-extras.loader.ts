import type { Logger } from '@nestjs/common';
import type { ETimeZone } from '@lib/shared/lib/date';
import type { IFieldItem } from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type { Filter, FilterInnerCode } from '../../shared/dto/kpi.dto';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import type { ListElementsBatchApi } from '../../shared/lib/list-elements-batch.util';
import type { KpiListReportFields } from '../lib/report-actions.util';
import type { ReportBreakdownColumn } from '../lib/report-breakdown.util';
import type { ReportColumnsPlan } from '../lib/report-columns-plan.util';
import type { ReportDueColumn } from '../lib/report-due.util';
import {
    reportActionFilter,
    reportUserPeriodFilter,
    type ReportBatchFields,
} from '../lib/report-main-filter.util';
import type { ReportRowColumn } from '../lib/report-row.util';
import { isReportTaskOverdue } from '../lib/report-tasks-overdue.util';
import { REPORT_TASKS_OVERDUE_COLUMN } from '../lib/report-extra-columns.util';
import {
    reportCellKey,
    type ReportTruncatedCells,
} from '../lib/report-truncation.util';
import {
    KpiBreakdownCalculator,
    type KpiBreakdownCounts,
} from './kpi-breakdown.calculator';
import { KpiDueCalculator, type KpiDueCounts } from './kpi-due.calculator';
import { KpiTagIndicatorsCalculator } from './kpi-tag-indicators.calculator';
import { KpiTasksReader, type KpiTasksBitrix } from './kpi-tasks.reader';

/** userId → число просроченных задач. */
export type KpiTasksOverdueCounts = Map<string, number>;

/** В отчёте есть колонка «Просрочено (задачи)». */
export const hasTasksOverdueColumn = (
    columns: readonly ReportRowColumn[],
): boolean => columns.some(column => column.kind === 'tasks');

/** Инстанс Битрикса расчёта: батч списков и задач — один и тот же. */
export type KpiReportExtrasBitrix = KpiTasksBitrix & {
    api: ListElementsBatchApi;
};

/**
 * Портал расчёта: домен; часовой пояс и группа задач обзвона — по запросу
 * (нужны только просрочкам по задачам). Группа не задана у портала явно —
 * undefined.
 */
export interface KpiReportExtrasPortal {
    domain: string;
    timezone(): ETimeZone;
    taskGroupId(): number | undefined;
}

/**
 * Показатели отчёта сверх основного батча — каждый своим батчем на ТОМ ЖЕ
 * инстансе Битрикса, строго после основного и по очереди: «К исполнению»,
 * подколонки признаков и типа клиента, просрочки по задачам. На пути
 * хранилища просрочки use-case читает отдельным загрузчиком на СВОЁМ
 * инстансе, параллельно с воротами (`KpiTasksOverdueFlight`). Нечего
 * считать — ни одной команды. НЕ Injectable: создаётся use-case'ом на
 * расчёт.
 */
export class KpiReportExtrasLoader {
    constructor(
        private readonly bitrix: KpiReportExtrasBitrix,
        private readonly portal: KpiReportExtrasPortal,
        private readonly logger: Logger,
    ) {}

    /** «К исполнению», затем подколонки — по составу колонок отчёта. */
    async dueAndBreakdowns(
        departament: readonly BXUserDto[],
        period: NormalizedReportPeriod,
        plan: ReportColumnsPlan,
        listKeys: ReportBatchFields,
        truncated?: ReportTruncatedCells,
    ): Promise<{ due: KpiDueCounts; breakdowns: KpiBreakdownCounts }> {
        const { found, eventAction, eventActionType } = plan;
        const due = await this.due(
            departament,
            period,
            plan.dueColumns,
            found,
            listKeys,
            {
                actions: eventAction.items ?? [],
                types: eventActionType.items ?? [],
            },
            truncated,
        );
        const breakdowns = await this.breakdowns(
            departament,
            period,
            plan.columns,
            found,
            listKeys,
            { all: plan.actions, reported: plan.reported },
            truncated,
        );
        return { due, breakdowns };
    }

    async due(
        departament: readonly BXUserDto[],
        period: NormalizedReportPeriod,
        columns: readonly ReportDueColumn[],
        found: KpiListReportFields,
        listKeys: ReportBatchFields,
        items: { actions: IFieldItem[]; types: IFieldItem[] },
        truncated?: ReportTruncatedCells,
    ): Promise<KpiDueCounts> {
        if (!columns.length) return new Map();
        return new KpiDueCalculator(this.bitrix.api, this.logger).compute({
            domain: this.portal.domain,
            departament,
            period,
            columns,
            list: {
                listId: listKeys.listId,
                responsibleId: listKeys.eventResponsibleId,
                actionId: listKeys.actionId,
                actionTypeId: listKeys.actionTypeId,
            },
            fields: found.due,
            actionItems: items.actions,
            typeItems: items.types,
            ...(truncated ? { truncated } : {}),
        });
    }

    /**
     * Подколонки строки — по записям колонок-источников с теми же
     * фильтрами; колонки автоматических признаков — своей выборкой по
     * признакам (тем же инстансом, следом). Числа — одной картой по коду
     * колонки.
     */
    async breakdowns(
        departament: readonly BXUserDto[],
        period: NormalizedReportPeriod,
        columns: readonly ReportRowColumn[],
        found: KpiListReportFields,
        listKeys: ReportBatchFields,
        actions: { all: readonly Filter[]; reported: readonly Filter[] },
        truncated?: ReportTruncatedCells,
    ): Promise<KpiBreakdownCounts> {
        const breakdowns = columns.flatMap(column =>
            column.kind === 'breakdown' ? [column.breakdown] : [],
        );
        const tagged = columns.flatMap(column =>
            column.kind === 'tag' ? [column.indicator] : [],
        );
        const counts: KpiBreakdownCounts = breakdowns.length
            ? await this.breakdownCounts(
                  departament,
                  period,
                  breakdowns,
                  found,
                  listKeys,
                  actions,
                  truncated,
              )
            : new Map<string, Map<FilterInnerCode, number>>();
        if (!tagged.length) return counts;
        const tagCounts = await new KpiTagIndicatorsCalculator(
            this.bitrix.api,
            this.logger,
        ).compute({
            domain: this.portal.domain,
            departament,
            listId: listKeys.listId,
            columns: tagged,
            fields: found.breakdown,
            bindings: found.bindings,
            filterOf: user => reportUserPeriodFilter(user, listKeys, period),
            ...(truncated ? { truncated } : {}),
        });
        return mergeCounts(counts, tagCounts);
    }

    private breakdownCounts(
        departament: readonly BXUserDto[],
        period: NormalizedReportPeriod,
        breakdowns: readonly ReportBreakdownColumn[],
        found: KpiListReportFields,
        listKeys: ReportBatchFields,
        actions: { all: readonly Filter[]; reported: readonly Filter[] },
        truncated?: ReportTruncatedCells,
    ): Promise<KpiBreakdownCounts> {
        return new KpiBreakdownCalculator(this.bitrix.api, this.logger).compute(
            {
                domain: this.portal.domain,
                departament,
                listId: listKeys.listId,
                columns: breakdowns,
                reported: actions.reported,
                fields: found.breakdown,
                filterOf: (user, action) =>
                    reportActionFilter(
                        user,
                        action,
                        actions.all,
                        listKeys,
                        period,
                    ),
                ...(truncated ? { truncated } : {}),
            },
        );
    }

    /**
     * «Просрочено (задачи)»: задачи группы обзвона сотрудника со сроком в
     * периоде, закрытые позже срока или не закрытые после срока. Группа
     * обзвона у портала не задана — в Битрикс не ходим: предупреждение и 0.
     * Сотрудники, у которых выборка упёрлась в предохранитель страниц, —
     * ячейкой в `truncated` (число занижено).
     */
    async tasksOverdue(
        departament: readonly BXUserDto[],
        period: NormalizedReportPeriod,
        columns: readonly ReportRowColumn[],
        now: Date,
        truncated?: ReportTruncatedCells,
    ): Promise<KpiTasksOverdueCounts> {
        const counts: KpiTasksOverdueCounts = new Map();
        if (!hasTasksOverdueColumn(columns)) return counts;
        const groupId = this.portal.taskGroupId();
        if (groupId === undefined) {
            this.logger.warn(
                `[${this.portal.domain}] «Просрочено (задачи)»: группа задач обзвона у портала не задана — 0`,
            );
            return counts;
        }
        const { rows: tasks, truncatedUserIds } = await new KpiTasksReader(
            this.bitrix,
            this.portal.timezone(),
            this.logger,
        ).loadReport({
            domain: this.portal.domain,
            departament,
            groupId,
            deadlineFrom: period.fromIso,
            deadlineTo: period.toIsoExclusive,
        });
        for (const userId of truncatedUserIds) {
            truncated?.add(
                reportCellKey(userId, REPORT_TASKS_OVERDUE_COLUMN.innerCode),
            );
        }
        for (const [userId, rows] of tasks) {
            counts.set(
                userId,
                rows.filter(task => isReportTaskOverdue(task, now.valueOf()))
                    .length,
            );
        }
        return counts;
    }
}

/** Две карты «сотрудник → колонка → число» одной (колонки не пересекаются). */
function mergeCounts(
    base: KpiBreakdownCounts,
    extra: KpiBreakdownCounts,
): KpiBreakdownCounts {
    for (const [userId, columns] of extra) {
        const merged = new Map(base.get(userId) ?? []);
        for (const [innerCode, count] of columns) merged.set(innerCode, count);
        base.set(userId, merged);
    }
    return base;
}

/** innerCode → число у сотрудника; нет — 0. */
export const countOf = (
    counts: ReadonlyMap<string, ReadonlyMap<FilterInnerCode, number>>,
    userId: string | number,
    innerCode: FilterInnerCode,
): number => counts.get(String(userId))?.get(innerCode) ?? 0;
