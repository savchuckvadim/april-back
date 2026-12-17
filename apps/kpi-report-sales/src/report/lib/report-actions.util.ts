import type {
    IField,
    IFieldItem,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import { EnumSalesKpiFieldCode } from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list.enum';
import type { Filter, FilterCode } from '../../shared/dto/kpi.dto';
import {
    ActionService,
    isDecisionCallInnerCode,
} from '../services/action.service';
import {
    listElementFieldOf,
    reportDueColumns,
    type ReportDueColumn,
    type ReportDueFields,
} from './report-due.util';
import type { ReportBreakdownFields } from './report-breakdown.util';
import type { ReportBindingFields } from './report-tag-rows.util';
import {
    withExtraColumns,
    type ReportExtraColumnsOptions,
} from './report-extra-columns.util';
import { reportRowColumns, type ReportRowColumn } from './report-row.util';
import {
    resolveReportViewOptions,
    type ReportViewOptions,
} from './report-view-options';

/**
 * Сборка действий KPI-отчёта из списка «KPI» портала — общая для расчёта
 * отчёта (`ReportKpiUseCase`) и каталога показателей страницы «Настройки
 * отчёта»: колонки и их названия обязаны совпадать.
 */

/** Поля списка KPI, по которым строится отчёт; нет поля в слепке — null/undefined. */
export interface KpiListReportFields {
    eventAction: IField | null;
    eventActionType: IField | null;
    actionId?: string;
    actionTypeId?: string;
    eventResponsibleId?: string;
    dateFieldForHookFrom?: string;
    dateFieldForHookTo?: string;
    /** Поля «К исполнению»: дата следующей коммуникации и тип события. */
    due: ReportDueFields;
    /** Поля подколонок: признаки события и тип клиента записи. */
    breakdown: ReportBreakdownFields;
    /** Привязки записи — для колонок автоматических признаков. */
    bindings: ReportBindingFields;
}

/**
 * Поля отчёта в полях списка KPI — по коду поля. Повтор кода — берётся
 * последнее поле (как было в use-case).
 */
export function findKpiListReportFields(
    listFields: readonly IField[] | undefined,
): KpiListReportFields {
    const byCode = new Map<string, IField>();
    for (const field of listFields ?? []) {
        byCode.set(String(field.code), field);
    }
    const eventAction = byCode.get(EnumSalesKpiFieldCode.event_action) ?? null;
    const eventActionType =
        byCode.get(EnumSalesKpiFieldCode.event_type) ?? null;
    const responsible = byCode.get(EnumSalesKpiFieldCode.responsible);
    const eventDate = byCode.get(EnumSalesKpiFieldCode.event_date);
    return {
        eventAction,
        eventActionType,
        actionId: eventAction?.bitrixCamelId,
        actionTypeId: eventActionType?.bitrixCamelId,
        eventResponsibleId: responsible?.bitrixCamelId,
        dateFieldForHookFrom: eventDate && '>' + eventDate.bitrixCamelId,
        dateFieldForHookTo: eventDate && '<' + eventDate.bitrixCamelId,
        due: {
            planDate: listElementFieldOf(
                byCode.get(EnumSalesKpiFieldCode.plan_date),
            ),
            eventType: listElementFieldOf(eventActionType ?? undefined),
        },
        breakdown: {
            tags: listElementFieldOf(byCode.get(EnumSalesKpiFieldCode.tags)),
            clientType: listElementFieldOf(
                byCode.get(EnumSalesKpiFieldCode.client_type),
            ),
        },
        bindings: {
            crm: listElementFieldOf(byCode.get(EnumSalesKpiFieldCode.crm)),
            company: listElementFieldOf(
                byCode.get(EnumSalesKpiFieldCode.crm_company),
            ),
            eventDate: listElementFieldOf(eventDate),
        },
    };
}

/**
 * Действия отчёта: каждое сочетание «тип события × действие», которое
 * `ActionService` распознаёт, по порядку колонок отчёта (`order`). При
 * `decisionCallsEnabled` звонок по решению даёт ещё и свои колонки «в т. ч.»
 * (сам он остаётся в группе «Звонок»).
 */
export function buildReportActions(
    actionItems: IFieldItem[],
    actionTypeItems: IFieldItem[],
    options: Pick<ReportViewOptions, 'decisionCallsEnabled'> = {},
): Filter[] {
    const actions = [] as Filter[];
    const actionService = new ActionService();
    if (actionTypeItems.length && actionItems.length) {
        for (const actionType of actionTypeItems) {
            for (const action of actionItems) {
                const actionData = actionService.getActionWithTypeData(
                    actionType,
                    action,
                );
                if (actionData?.actionTypeItem && actionData?.actionItem) {
                    actions.push(actionData);
                }
                const decision = options.decisionCallsEnabled
                    ? actionService.getDecisionCallAction(actionType, action)
                    : null;
                if (decision) actions.push(decision);
            }
        }
    }
    return actions.sort((a, b) => a.order - b.order);
}

/** Коды действий «Звонок», по которым use-case запрашивает Битрикс. */
const REPORT_CALL_CODES: readonly FilterCode[] = ['call_plan', 'call_done'];

/**
 * Запрашивает ли расчёт отчёта это действие — тот же отбор, что в
 * `generateBatchCommands` use-case: не звонки — все; из звонков — только
 * `call_plan` и `call_done` (остальные типы «Звонка» добавляются к ним) и
 * отдельные колонки звонка по решению (есть только при настройке портала).
 */
export function isQueriedReportAction(
    action: Pick<Filter, 'innerCode' | 'code'>,
): boolean {
    const innerCode = action.innerCode;
    if (!innerCode.includes('call')) return true;
    if (isDecisionCallInnerCode(innerCode)) return true;
    const isCommunicationResult = innerCode.includes('result_communication');
    const isNoResult = innerCode.includes('noresult_communication');
    return (
        !isCommunicationResult &&
        !isNoResult &&
        REPORT_CALL_CODES.includes(action.code)
    );
}

/** Действия, по которым отчёт шлёт команду батча — только они попадают в строку. */
export function reportedActions(actions: readonly Filter[]): Filter[] {
    return actions.filter(isQueriedReportAction);
}

/** Колонка таблицы событий: код показателя и название, как в отчёте. */
export interface ReportEventColumn {
    innerCode: string;
    name: string;
    /** Вид колонки: действие, сводная, «К исполнению», подколонка, задачи. */
    kind?: ReportRowColumn['kind'];
}

/** Что ещё учитывать в составе колонок (настройки вида отчёта портала). */
export type ReportEventColumnsOptions = ReportViewOptions;

/**
 * Колонки строки отчёта в порядке отчёта: сначала «План» и
 * «Результативные» (есть, только если есть их звонок-источник), затем
 * «К исполнению» (если переданы), затем действия, которые отчёт
 * запрашивает — тот же порядок, что у строки `ReportKpiUseCase`.
 */
export function reportEventColumns(
    actions: readonly Filter[],
    due: readonly ReportDueColumn[] = [],
    extras?: ReportExtraColumnsOptions,
): ReportEventColumn[] {
    const columns = reportRowColumns(reportedActions(actions), due);
    return (extras ? withExtraColumns(columns, extras) : columns).map(
        ({ innerCode, name, kind }) => ({ innerCode, name, kind }),
    );
}

/**
 * Колонки событий по полям списка KPI портала. Нет списка или полей
 * действия и типа — колонок нет (отчёт на таком портале не строится).
 * «К исполнению» — только по опции и только если в списке есть поле даты
 * следующей коммуникации; звонки по решению отдельно — только по опции и
 * только если в списке есть этот тип события. Подколонки признаков и типа
 * клиента — по настройкам и только при полях записи в списке; «Просрочено
 * (задачи)» — по опции, в конце.
 */
export function reportEventColumnsOfList(
    listFields: readonly IField[] | undefined,
    options: ReportEventColumnsOptions = {},
): ReportEventColumn[] {
    const fields = findKpiListReportFields(listFields);
    if (!fields.eventAction || !fields.eventActionType) return [];
    const actions = buildReportActions(
        fields.eventAction.items ?? [],
        fields.eventActionType.items ?? [],
        options,
    );
    const due = options.dueEnabled
        ? reportDueColumns(reportedActions(actions), fields.due)
        : [];
    const view = resolveReportViewOptions(options);
    return reportEventColumns(actions, due, {
        breakdowns: view,
        fields: fields.breakdown,
        tagIndicators: view,
        tasksOverdue: view.tasksOverdueEnabled,
    });
}
