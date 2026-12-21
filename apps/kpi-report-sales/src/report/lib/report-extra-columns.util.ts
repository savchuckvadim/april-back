import type { Filter, FilterInnerCode } from '../../shared/dto/kpi.dto';
import {
    breakdownColumnsOf,
    type ReportBreakdownFields,
} from './report-breakdown.util';
import type { ReportRowColumn } from './report-row.util';
import {
    tagIndicatorColumnsOf,
    type ReportTagIndicatorsOptions,
} from './report-tag-indicators.util';
import type { ReportViewBreakdowns } from './report-view-options';

/**
 * Дополнительные колонки строки KPI-отчёта по настройкам портала:
 * подколонки признаков и типа клиента, колонки автоматических признаков
 * («Взято в работу», «На решение») и «Просрочено (задачи)». Порядок —
 * общий для расчёта (`ReportKpiUseCase`) и каталога своих названий.
 */

/** Колонка «Просрочено (задачи)» — в конце строки (report_view_tasks_overdue). */
export const REPORT_TASKS_OVERDUE_COLUMN = {
    innerCode: 'tasks_overdue',
    name: 'Просрочено (задачи)',
} as const satisfies { innerCode: FilterInnerCode; name: string };

/**
 * Показатели «меньше — лучше»: в рейтингах сортируются по возрастанию,
 * первое место (подсветка победителя) — у наименьшего значения.
 */
export const REPORT_LOWER_IS_BETTER_CODES: ReadonlySet<string> = new Set([
    REPORT_TASKS_OVERDUE_COLUMN.innerCode,
]);

/** Показатель «меньше — лучше» (по коду колонки). */
export const isLowerBetterKpiCode = (code: string): boolean =>
    REPORT_LOWER_IS_BETTER_CODES.has(code);

/**
 * Что добавить к колонкам строки: подколонки, колонки автоматических
 * признаков (не заданы — нет) и колонку просрочек по задачам.
 */
export interface ReportExtraColumnsOptions {
    breakdowns: ReportViewBreakdowns;
    fields: ReportBreakdownFields;
    tagIndicators?: ReportTagIndicatorsOptions;
    tasksOverdue: boolean;
}

/** Поля действия, которые копируются в KPI колонки. */
function templateOf(column: ReportRowColumn): Filter {
    switch (column.kind) {
        case 'action':
            return column.action;
        case 'breakdown':
            return column.breakdown.template;
        default:
            return column.template;
    }
}

/**
 * Колонки строки с подколонками (вплотную за своим показателем — действием
 * или сводной; у сводной источник — её состав из запрошенных действий) и
 * колонкой «Просрочено (задачи)» в конце. Без настроек — те же колонки.
 */
export function withExtraColumns(
    columns: readonly ReportRowColumn[],
    options: ReportExtraColumnsOptions,
): ReportRowColumn[] {
    const actionCodes = new Set(
        columns.flatMap(column =>
            column.kind === 'action' ? [column.innerCode] : [],
        ),
    );
    const seen = new Set<FilterInnerCode>();
    const result: ReportRowColumn[] = [];
    for (const column of columns) {
        result.push(column);
        if (column.kind !== 'action' && column.kind !== 'sum') continue;
        if (seen.has(column.innerCode)) continue;
        seen.add(column.innerCode);
        const sourceInnerCodes =
            column.kind === 'sum'
                ? column.sourceInnerCodes.filter(code => actionCodes.has(code))
                : [column.innerCode];
        const base = {
            innerCode: column.innerCode,
            name: column.name,
            template: templateOf(column),
            sourceInnerCodes,
        };
        for (const breakdown of breakdownColumnsOf(
            base,
            options.breakdowns,
            options.fields,
        )) {
            result.push({
                kind: 'breakdown',
                innerCode: breakdown.innerCode,
                name: breakdown.name,
                breakdown,
            });
        }
    }
    // Колонки автоматических признаков — в конце, перед просрочками; шаблон
    // KPI — первая колонка строки (как у просрочек).
    if (options.tagIndicators && columns.length) {
        for (const indicator of tagIndicatorColumnsOf(
            options.tagIndicators,
            options.fields,
        )) {
            result.push({
                kind: 'tag',
                innerCode: indicator.innerCode,
                name: indicator.name,
                template: templateOf(columns[0]),
                indicator,
            });
        }
    }
    if (options.tasksOverdue && columns.length) {
        result.push({
            kind: 'tasks',
            innerCode: REPORT_TASKS_OVERDUE_COLUMN.innerCode,
            name: REPORT_TASKS_OVERDUE_COLUMN.name,
            template: templateOf(columns[0]),
        });
    }
    return result;
}
