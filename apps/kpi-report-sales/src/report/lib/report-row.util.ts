import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type {
    Filter,
    FilterInnerCode,
    KPI,
    ReportData,
} from '../../shared/dto/kpi.dto';
import type { ReportBreakdownColumn } from './report-breakdown.util';
import type { ReportTagIndicatorColumn } from './report-tag-indicators.util';
import {
    REPORT_DUE_TOTAL_COLUMN,
    type ReportDueColumn,
} from './report-due.util';

/**
 * Колонки строки KPI-отчёта — единый порядок для расчёта (`ReportKpiUseCase`)
 * и каталога показателей страницы «Настройки отчёта»: сначала сводные
 * «План» и «Результативные», затем «К исполнению» (если включены на
 * портале), затем действия в порядке отчёта.
 */

/** Сводные колонки: сумма компонентов; шаблон KPI — действие «Звонок». */
export const REPORT_RESULT_COMMUNICATION_COLUMNS = {
    plan: {
        innerCode: 'result_communication_plan',
        name: 'План',
        templateInnerCode: 'call_plan',
        sourceInnerCodes: ['call_plan', 'site_plan', 'presentation_plan'],
    },
    done: {
        innerCode: 'result_communication_done',
        name: 'Результативные',
        templateInnerCode: 'call_done',
        sourceInnerCodes: ['call_done', 'site_done', 'presentation_done'],
    },
} as const satisfies Record<
    'plan' | 'done',
    {
        innerCode: FilterInnerCode;
        name: string;
        /** Действие, чьи поля копируются в KPI сводной колонки (есть оно — есть колонка). */
        templateInnerCode: FilterInnerCode;
        /** Что суммируется. */
        sourceInnerCodes: readonly FilterInnerCode[];
    }
>;

/** Колонка строки: действие из батча, сумма действий либо «К исполнению». */
export type ReportRowColumn =
    | {
          kind: 'action';
          innerCode: FilterInnerCode;
          name: string;
          action: Filter;
      }
    | {
          kind: 'sum';
          innerCode: FilterInnerCode;
          name: string;
          template: Filter;
          sourceInnerCodes: readonly FilterInnerCode[];
      }
    | {
          kind: 'due';
          innerCode: FilterInnerCode;
          name: string;
          template: Filter;
      }
    | {
          kind: 'breakdown';
          innerCode: FilterInnerCode;
          name: string;
          breakdown: ReportBreakdownColumn;
      }
    | {
          kind: 'tag';
          innerCode: FilterInnerCode;
          name: string;
          template: Filter;
          indicator: ReportTagIndicatorColumn;
      }
    | {
          kind: 'tasks';
          innerCode: FilterInnerCode;
          name: string;
          template: Filter;
      };

/**
 * Колонки строки по запрошенным действиям (те, по которым есть команда
 * батча) и колонкам «К исполнению». Сводная колонка есть, только если есть
 * её действие-шаблон; «К исполнению» (сводная и по группам) — только если
 * групп не пусто.
 */
export function reportRowColumns(
    reported: readonly Filter[],
    due: readonly ReportDueColumn[],
): ReportRowColumn[] {
    const byInnerCode = new Map<FilterInnerCode, Filter>();
    for (const action of reported) {
        if (!byInnerCode.has(action.innerCode)) {
            byInnerCode.set(action.innerCode, action);
        }
    }
    const sums: ReportRowColumn[] = Object.values(
        REPORT_RESULT_COMMUNICATION_COLUMNS,
    ).flatMap(column => {
        const template = byInnerCode.get(column.templateInnerCode);
        return template
            ? [
                  {
                      kind: 'sum' as const,
                      innerCode: column.innerCode,
                      name: column.name,
                      template,
                      sourceInnerCodes: column.sourceInnerCodes,
                  },
              ]
            : [];
    });
    const dues: ReportRowColumn[] = due.length
        ? [
              {
                  kind: 'due' as const,
                  innerCode: REPORT_DUE_TOTAL_COLUMN.innerCode,
                  name: REPORT_DUE_TOTAL_COLUMN.name,
                  template: due[0].template,
              },
              ...due.map(column => ({
                  kind: 'due' as const,
                  innerCode: column.innerCode,
                  name: column.name,
                  template: column.template,
              })),
          ]
        : [];
    return [
        ...sums,
        ...dues,
        ...reported.map(action => ({
            kind: 'action' as const,
            innerCode: action.innerCode,
            name: action.name ?? '',
            action,
        })),
    ];
}

/**
 * Откуда строка берёт числа: счётчик действия из батча, «К исполнению»,
 * подколонки и колонки автоматических признаков (`breakdownCount` — по
 * коду колонки), просрочки по задачам (нет источника — 0).
 */
export interface ReportRowCounts {
    actionCount(action: Filter): number;
    dueCount(innerCode: FilterInnerCode): number;
    breakdownCount?(innerCode: FilterInnerCode): number;
    tasksOverdueCount?(): number;
}

/** KPI сводной/«К исполнению» колонки: поля действия-шаблона со своими кодом и названием. */
function syntheticKpi(
    innerCode: FilterInnerCode,
    name: string,
    template: Filter,
    count: number,
): KPI {
    return {
        id: innerCode,
        action: { ...template, innerCode, name },
        count,
    };
}

/**
 * Строка отчёта сотрудника: KPI на каждую колонку (count 0 при нуле) —
 * кардинальность фиксирована составом колонок, а не ответом Битрикса.
 */
export function buildReportRow(
    user: BXUserDto,
    columns: readonly ReportRowColumn[],
    counts: ReportRowCounts,
): ReportData {
    const actionCounts = new Map<FilterInnerCode, number>();
    for (const column of columns) {
        if (column.kind !== 'action') continue;
        actionCounts.set(
            column.innerCode,
            (actionCounts.get(column.innerCode) ?? 0) +
                counts.actionCount(column.action),
        );
    }
    const kpi = columns.map((column): KPI => {
        switch (column.kind) {
            case 'action':
                return {
                    id: column.innerCode,
                    action: column.action,
                    count: actionCounts.get(column.innerCode) ?? 0,
                };
            case 'sum':
                return syntheticKpi(
                    column.innerCode,
                    column.name,
                    column.template,
                    column.sourceInnerCodes.reduce(
                        (sum, code) => sum + (actionCounts.get(code) ?? 0),
                        0,
                    ),
                );
            case 'due':
                return syntheticKpi(
                    column.innerCode,
                    column.name,
                    column.template,
                    counts.dueCount(column.innerCode),
                );
            case 'breakdown':
                return syntheticKpi(
                    column.innerCode,
                    column.name,
                    column.breakdown.template,
                    counts.breakdownCount?.(column.innerCode) ?? 0,
                );
            case 'tag':
                return syntheticKpi(
                    column.innerCode,
                    column.name,
                    column.template,
                    counts.breakdownCount?.(column.innerCode) ?? 0,
                );
            case 'tasks':
                return syntheticKpi(
                    column.innerCode,
                    column.name,
                    column.template,
                    counts.tasksOverdueCount?.() ?? 0,
                );
        }
    });
    return {
        id: Number(user.ID),
        user,
        userName: `${user.NAME} ${user.LAST_NAME}`,
        kpi,
    };
}
