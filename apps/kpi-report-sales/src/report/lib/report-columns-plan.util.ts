import type { IField } from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { Filter } from '../../shared/dto/kpi.dto';
import {
    buildReportActions,
    findKpiListReportFields,
    reportedActions,
    type KpiListReportFields,
} from './report-actions.util';
import { reportDueColumns, type ReportDueColumn } from './report-due.util';
import { withExtraColumns } from './report-extra-columns.util';
import { reportRowColumns, type ReportRowColumn } from './report-row.util';
import type { ResolvedReportViewOptions } from './report-view-options';

/**
 * Состав KPI-отчёта портала: поля списка KPI, действия, запрошенные
 * действия, колонки «К исполнению» и итоговые колонки строки. Один расчёт
 * на отчёт из Битрикса (`ReportKpiUseCase`) и счёт того же отчёта из
 * хранилища показателей по дням — колонки обязаны совпадать.
 */
export interface ReportColumnsPlan {
    found: KpiListReportFields;
    /** Поля «действие» и «тип события» (на портале без них отчёт падает). */
    eventAction: IField;
    eventActionType: IField;
    /** Все распознанные сочетания «тип × действие» (в т. ч. типы группы «Звонок»). */
    actions: Filter[];
    /** Действия, по которым отчёт считает колонки. */
    reported: Filter[];
    dueColumns: ReportDueColumn[];
    columns: ReportRowColumn[];
}

/**
 * Состав отчёта по полям списка KPI и настройкам вида. Отсутствующее поле
 * действия или типа приходит пустым, как и раньше: на портале без этих
 * полей отчёт падает при сборке действий. «К исполнению» выключено на
 * портале — ни колонок, ни запросов (решение владельца).
 */
export function buildReportColumnsPlan(
    listFields: readonly IField[] | undefined,
    view: ResolvedReportViewOptions,
): ReportColumnsPlan {
    const found = findKpiListReportFields(listFields);
    const eventAction = found.eventAction as IField;
    const eventActionType = found.eventActionType as IField;
    const actions = buildReportActions(
        eventAction.items,
        eventActionType.items,
        view,
    );
    const reported = reportedActions(actions);
    const dueColumns = view.dueEnabled
        ? reportDueColumns(reported, found.due)
        : [];
    const columns = withExtraColumns(reportRowColumns(reported, dueColumns), {
        breakdowns: view,
        fields: found.breakdown,
        tagIndicators: view,
        tasksOverdue: view.tasksOverdueEnabled,
    });
    return {
        found,
        eventAction,
        eventActionType,
        actions,
        reported,
        dueColumns,
        columns,
    };
}
