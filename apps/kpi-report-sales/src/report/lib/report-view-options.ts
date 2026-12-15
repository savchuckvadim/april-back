import {
    normalizeReportViewClientTypeSplit,
    normalizeReportViewTagColumns,
    parseReportViewClientTypeSplit,
    parseReportViewTagColumns,
    type EnumPortalAppCode,
    type PortalAppSettingsValues,
    type ReportViewTagColumn,
} from '@lib/portal-lib/store/app-settings';

/**
 * Настройки вида отчёта портала, которые меняют СОСТАВ колонок таблицы
 * событий (а значит, и батч, и ключ кэша). Один тип на весь путь:
 * настройки портала → контроллер → задача очереди → ключ кэша → use-case →
 * каталог показателей «Настроек отчёта».
 */

/** Переключатели колонок. */
export interface ReportViewFlags {
    /** Показатели «К исполнению» (ключ портала report_view_due_enabled). */
    dueEnabled?: boolean;
    /**
     * Звонки по решению отдельными колонками «в т. ч.» (ключ портала
     * report_view_decision_calls).
     */
    decisionCallsEnabled?: boolean;
    /** Колонка «Просрочено (задачи)» (ключ портала report_view_tasks_overdue). */
    tasksOverdueEnabled?: boolean;
}

/** Подколонка признака с названием признака для заголовка колонки. */
export interface ReportViewTagColumnOption extends ReportViewTagColumn {
    title: string;
}

/** Подколонки: признаки события и разрез по типу клиента. */
export interface ReportViewBreakdowns {
    /** Ключ портала report_view_tag_columns + названия из каталога признаков. */
    tagColumns?: readonly ReportViewTagColumnOption[];
    /** Ключ портала report_view_client_type_split. */
    clientTypeSplit?: readonly string[];
    /**
     * Ключ портала report_view_client_type_commerce_merge: ИП, физлица и
     * адвокаты — в «коммерсы», вместо «прочих» — «тип не задан».
     */
    clientTypeCommerceMerge?: boolean;
}

export interface ReportViewOptions
    extends ReportViewFlags,
        ReportViewBreakdowns {}

/** Все поля заданы: только настоящее «да» включает, списки очищены. */
export type ResolvedReportViewOptions = Required<ReportViewFlags> & {
    tagColumns: ReportViewTagColumnOption[];
    clientTypeSplit: string[];
    clientTypeCommerceMerge: boolean;
};

/** Код признака → название; нет названия — показывается код. */
export type ReportTagTitles = Readonly<Record<string, string>>;

/** Подколонки признаков: очищенные + название каждого признака. */
function withTitles(
    columns: readonly ReportViewTagColumn[],
    titleOf: (tag: string) => string | undefined,
): ReportViewTagColumnOption[] {
    return normalizeReportViewTagColumns(columns).map(column => ({
        ...column,
        title: titleOf(column.tag)?.trim() || column.tag,
    }));
}

/** Незаданное и не-true — выключено; списки — через ту же чистку, что у настроек. */
export const resolveReportViewOptions = (
    options?: ReportViewOptions,
): ResolvedReportViewOptions => {
    const given = options?.tagColumns ?? [];
    return {
        dueEnabled: options?.dueEnabled === true,
        decisionCallsEnabled: options?.decisionCallsEnabled === true,
        tasksOverdueEnabled: options?.tasksOverdueEnabled === true,
        tagColumns: withTitles(
            given,
            tag => given.find(column => column.tag === tag)?.title,
        ),
        clientTypeSplit: normalizeReportViewClientTypeSplit(
            options?.clientTypeSplit ?? [],
        ),
        clientTypeCommerceMerge: options?.clientTypeCommerceMerge === true,
    };
};

/** Есть ли подколонки (признаки или разрез) — нужна ли выборка записей. */
export const hasReportBreakdowns = (
    options: Pick<ReportViewOptions, 'tagColumns' | 'clientTypeSplit'>,
): boolean =>
    (options.tagColumns?.length ?? 0) > 0 ||
    (options.clientTypeSplit?.length ?? 0) > 0;

type KpiSalesSettings = PortalAppSettingsValues<
    typeof EnumPortalAppCode.kpiSales
>;

/**
 * Ключи kpiSales, из которых собираются опции вида отчёта. «В коммерцию»
 * необязателен: страница «Настроек отчёта» (portal-view) его пока не
 * читает — меняется в админке.
 */
export type ReportViewSettingValues = Pick<
    KpiSalesSettings,
    | 'reportViewDueEnabled'
    | 'reportViewDecisionCalls'
    | 'reportViewTasksOverdue'
    | 'reportViewTagColumns'
    | 'reportViewClientTypeSplit'
> &
    Partial<Pick<KpiSalesSettings, 'reportViewClientTypeCommerceMerge'>>;

/**
 * Сохранённые настройки kpiSales → опции состава колонок. Названия
 * признаков — из каталога (`tagTitles`); не передан — названия = коды.
 */
export const reportViewOptionsFromSettings = (
    values: ReportViewSettingValues,
    tagTitles: ReportTagTitles = {},
): ResolvedReportViewOptions => ({
    dueEnabled: values.reportViewDueEnabled === true,
    decisionCallsEnabled: values.reportViewDecisionCalls === true,
    tasksOverdueEnabled: values.reportViewTasksOverdue === true,
    tagColumns: withTitles(
        parseReportViewTagColumns(values.reportViewTagColumns),
        tag => tagTitles[tag],
    ),
    clientTypeSplit: parseReportViewClientTypeSplit(
        values.reportViewClientTypeSplit,
    ),
    clientTypeCommerceMerge: values.reportViewClientTypeCommerceMerge === true,
});
