import {
    isReportBreakdownColumnCode,
    normalizeReportViewClientTypeSplit,
    normalizeReportViewTagColumns,
    parseReportViewCommerceTypes,
    REPORT_VIEW_LABEL_PREFIXES,
    serializeReportViewClientTypeSplit,
    serializeReportViewTagColumns,
    type ReportViewTagColumn,
} from '@lib/portal-lib/store/app-settings';
import {
    reportViewOptionsFromSettings,
    type ReportViewOptions,
} from '../report';
import type {
    PortalViewChanges,
    PortalViewIndicator,
    PortalViewSettingValues,
    PortalViewSettingsPatch,
    PortalViewState,
} from './portal-view.types';

/**
 * Состав колонок вида отчёта: переключатели («К исполнению», звонки по
 * решению, просрочки по задачам, «Взято в работу», «На решение») и
 * подколонки (признаки, тип клиента) —
 * разбор из настроек, изменения запроса, патч ключей и чистка своих
 * названий подколонок. Отдельно от portal-view.util, чтобы тот не рос.
 */

type BreakdownsState = Pick<
    PortalViewState,
    | 'dueEnabled'
    | 'decisionCallsEnabled'
    | 'tasksOverdueEnabled'
    | 'tagColumns'
    | 'clientTypeSplit'
    | 'clientTypeCommerceMerge'
    | 'takenToWorkEnabled'
    | 'takenToWorkCommerceTypes'
    | 'sentToDecisionEnabled'
>;

type BreakdownsChanges = Pick<
    PortalViewChanges,
    | 'tasksOverdueEnabled'
    | 'tagColumns'
    | 'clientTypeSplit'
    | 'clientTypeCommerceMerge'
    | 'takenToWorkEnabled'
    | 'takenToWorkCommerceTypes'
    | 'sentToDecisionEnabled'
>;

/** Сохранённые ключи → состав колонок; незаданное — выключено и пусто. */
export function breakdownsViewFromSettings(
    values: PortalViewSettingValues,
): BreakdownsState {
    const options = reportViewOptionsFromSettings(values);
    return {
        dueEnabled: options.dueEnabled,
        decisionCallsEnabled: options.decisionCallsEnabled,
        tasksOverdueEnabled: options.tasksOverdueEnabled,
        // Названия признаков в состоянии не хранятся — только коды.
        tagColumns: options.tagColumns.map(({ tag, indicators }) => ({
            tag,
            indicators,
        })),
        clientTypeSplit: options.clientTypeSplit,
        // Только включённое — вид «как раньше» не меняется.
        ...(options.clientTypeCommerceMerge
            ? { clientTypeCommerceMerge: true }
            : {}),
        takenToWorkEnabled: options.takenToWorkEnabled,
        takenToWorkCommerceTypes: options.takenToWorkCommerceTypes,
        sentToDecisionEnabled: options.sentToDecisionEnabled,
    };
}

const isGivenValue = <T>(value: T | null | undefined): value is T =>
    value !== undefined && value !== null;

/** Переключатель просрочек и подколонки из запроса: только переданные, очищены. */
export function breakdownsChanges(request: {
    [K in keyof BreakdownsChanges]?: BreakdownsChanges[K] | null;
}): BreakdownsChanges {
    const { tasksOverdueEnabled, tagColumns, clientTypeSplit } = request;
    const { clientTypeCommerceMerge } = request;
    const { takenToWorkEnabled, takenToWorkCommerceTypes } = request;
    const { sentToDecisionEnabled } = request;
    return {
        ...(isGivenValue(tasksOverdueEnabled) ? { tasksOverdueEnabled } : {}),
        ...(isGivenValue(takenToWorkEnabled) ? { takenToWorkEnabled } : {}),
        ...(isGivenValue(sentToDecisionEnabled)
            ? { sentToDecisionEnabled }
            : {}),
        ...(isGivenValue(takenToWorkCommerceTypes)
            ? {
                  takenToWorkCommerceTypes: parseReportViewCommerceTypes(
                      takenToWorkCommerceTypes.join(','),
                  ),
              }
            : {}),
        ...(isGivenValue(clientTypeCommerceMerge)
            ? { clientTypeCommerceMerge }
            : {}),
        ...(isGivenValue(tagColumns)
            ? { tagColumns: normalizeReportViewTagColumns(tagColumns) }
            : {}),
        ...(isGivenValue(clientTypeSplit)
            ? {
                  clientTypeSplit:
                      normalizeReportViewClientTypeSplit(clientTypeSplit),
              }
            : {}),
    };
}

/** Состав колонок из изменений: только переданное (для каталога при сохранении). */
export function breakdownsSwitches(
    changes: BreakdownsChanges,
): ReportViewOptions {
    return {
        ...(changes.tasksOverdueEnabled === undefined
            ? {}
            : { tasksOverdueEnabled: changes.tasksOverdueEnabled }),
        ...(changes.tagColumns === undefined
            ? {}
            : { tagColumns: withCodeTitles(changes.tagColumns) }),
        ...(changes.clientTypeSplit === undefined
            ? {}
            : { clientTypeSplit: changes.clientTypeSplit }),
        ...(changes.clientTypeCommerceMerge === undefined
            ? {}
            : { clientTypeCommerceMerge: changes.clientTypeCommerceMerge }),
        ...(changes.takenToWorkEnabled === undefined
            ? {}
            : { takenToWorkEnabled: changes.takenToWorkEnabled }),
        ...(changes.sentToDecisionEnabled === undefined
            ? {}
            : { sentToDecisionEnabled: changes.sentToDecisionEnabled }),
        ...(changes.takenToWorkCommerceTypes === undefined
            ? {}
            : { takenToWorkCommerceTypes: changes.takenToWorkCommerceTypes }),
    };
}

/** Подколонки признаков с названием-кодом (название подставит каталог). */
export const withCodeTitles = (columns: readonly ReportViewTagColumn[]) =>
    columns.map(column => ({ ...column, title: column.tag }));

/** Изменения → патч ключей схемы; пустые наборы пишутся пустой строкой. */
export function breakdownsSettingsPatch(
    changes: PortalViewChanges,
): Pick<
    PortalViewSettingsPatch,
    | 'reportViewTasksOverdue'
    | 'reportViewTagColumns'
    | 'reportViewClientTypeSplit'
    | 'reportViewClientTypeCommerceMerge'
    | 'reportViewTakenToWork'
    | 'reportViewTakenToWorkCommerceTypes'
    | 'reportViewSentToDecision'
> {
    return {
        ...(changes.tasksOverdueEnabled === undefined
            ? {}
            : { reportViewTasksOverdue: changes.tasksOverdueEnabled }),
        ...(changes.tagColumns === undefined
            ? {}
            : {
                  reportViewTagColumns: serializeReportViewTagColumns(
                      changes.tagColumns,
                  ),
              }),
        ...(changes.clientTypeSplit === undefined
            ? {}
            : {
                  reportViewClientTypeSplit: serializeReportViewClientTypeSplit(
                      changes.clientTypeSplit,
                  ),
              }),
        ...(changes.clientTypeCommerceMerge === undefined
            ? {}
            : {
                  reportViewClientTypeCommerceMerge:
                      changes.clientTypeCommerceMerge,
              }),
        ...(changes.takenToWorkEnabled === undefined
            ? {}
            : { reportViewTakenToWork: changes.takenToWorkEnabled }),
        ...(changes.sentToDecisionEnabled === undefined
            ? {}
            : { reportViewSentToDecision: changes.sentToDecisionEnabled }),
        ...(changes.takenToWorkCommerceTypes === undefined
            ? {}
            : {
                  reportViewTakenToWorkCommerceTypes:
                      changes.takenToWorkCommerceTypes.join(','),
              }),
    };
}

/**
 * Свои названия без подколонок, которых нет в каталоге: набор подколонок
 * меняется настройками (тем же запросом или раньше), а фронт мог прислать
 * названия из прежнего каталога. Отбрасываются молча — проверке «ключ из
 * каталога» подлежат только самостоятельные показатели.
 */
export function withoutStaleBreakdownLabels(
    labels: Readonly<Record<string, string>>,
    indicators: readonly Pick<PortalViewIndicator, 'key'>[],
): Record<string, string> {
    const known = new Set(indicators.map(indicator => indicator.key));
    const prefix = `${REPORT_VIEW_LABEL_PREFIXES.event}:`;
    return Object.fromEntries(
        Object.entries(labels).filter(
            ([key]) =>
                known.has(key) ||
                !key.startsWith(prefix) ||
                !isReportBreakdownColumnCode(key.slice(prefix.length)),
        ),
    );
}
