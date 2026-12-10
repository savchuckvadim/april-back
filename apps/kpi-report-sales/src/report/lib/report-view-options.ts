import type {
    EnumPortalAppCode,
    PortalAppSettingsValues,
} from '@lib/portal-lib/store/app-settings';

/**
 * Настройки вида отчёта портала, которые меняют СОСТАВ колонок таблицы
 * событий (а значит, и батч, и ключ кэша). Один тип на весь путь:
 * настройки портала → контроллер → задача очереди → ключ кэша → use-case →
 * каталог показателей «Настроек отчёта».
 */
export interface ReportViewOptions {
    /** Показатели «К исполнению» (ключ портала report_view_due_enabled). */
    dueEnabled?: boolean;
    /**
     * Звонки по решению отдельными колонками «в т. ч.» (ключ портала
     * report_view_decision_calls).
     */
    decisionCallsEnabled?: boolean;
}

/** Все флаги заданы: только настоящее «да» включает. */
export type ResolvedReportViewOptions = Required<ReportViewOptions>;

/** Незаданное и не-true — выключено. */
export const resolveReportViewOptions = (
    options?: ReportViewOptions,
): ResolvedReportViewOptions => ({
    dueEnabled: options?.dueEnabled === true,
    decisionCallsEnabled: options?.decisionCallsEnabled === true,
});

type KpiSalesSettings = PortalAppSettingsValues<
    typeof EnumPortalAppCode.kpiSales
>;

/** Сохранённые настройки kpiSales → флаги состава колонок. */
export const reportViewOptionsFromSettings = (
    values: Pick<
        KpiSalesSettings,
        'reportViewDueEnabled' | 'reportViewDecisionCalls'
    >,
): ResolvedReportViewOptions =>
    resolveReportViewOptions({
        dueEnabled: values.reportViewDueEnabled === true,
        decisionCallsEnabled: values.reportViewDecisionCalls === true,
    });
