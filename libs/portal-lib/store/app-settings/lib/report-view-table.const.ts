import type { PortalAppSettingOption } from '../portal-app-settings.schema';

/**
 * Вид таблиц KPI-отчёта по умолчанию для портала (ключи
 * `report_view_table_*` приложения kpi-sales, решение владельца 15.12.2026):
 * группы колонок в шапке и вид шапки — для сотрудников, которые не меняли
 * свою «Мою таблицу». Личная настройка сотрудника главнее. По умолчанию —
 * как до 15.12: групп нет, полные названия. Меняет только суперпользователь.
 */

/** Вид шапки таблиц: полные названия, короткие названия или иконки. */
export const REPORT_VIEW_TABLE_HEADER = {
    full: 'full',
    short: 'short',
    icons: 'icons',
} as const;
export type ReportViewTableHeader =
    (typeof REPORT_VIEW_TABLE_HEADER)[keyof typeof REPORT_VIEW_TABLE_HEADER];

export const REPORT_VIEW_TABLE_HEADERS: readonly ReportViewTableHeader[] =
    Object.values(REPORT_VIEW_TABLE_HEADER);

/** Варианты вида шапки для админки. */
export const REPORT_VIEW_TABLE_HEADER_OPTIONS = [
    {
        code: REPORT_VIEW_TABLE_HEADER.full,
        name: 'Полные названия (как раньше)',
    },
    { code: REPORT_VIEW_TABLE_HEADER.short, name: 'Короткие названия' },
    { code: REPORT_VIEW_TABLE_HEADER.icons, name: 'Иконки' },
] as const satisfies readonly (PortalAppSettingOption & {
    code: ReportViewTableHeader;
})[];

/** Вид таблиц портала по умолчанию: группы колонок и вид шапки. */
export interface ReportViewTableDefaults {
    groups: boolean;
    header: ReportViewTableHeader;
}

/** Значения по умолчанию — как до 15.12: одна строка шапки, полные названия. */
export const REPORT_VIEW_TABLE_DEFAULTS: Readonly<ReportViewTableDefaults> = {
    groups: false,
    header: REPORT_VIEW_TABLE_HEADER.full,
};

export const isReportViewTableHeader = (
    value: unknown,
): value is ReportViewTableHeader =>
    (REPORT_VIEW_TABLE_HEADERS as readonly unknown[]).includes(value);

/** Значение настройки → вид шапки; непонятное или пустое — полные названия. */
export const resolveReportViewTableHeader = (
    value: unknown,
): ReportViewTableHeader =>
    isReportViewTableHeader(value) ? value : REPORT_VIEW_TABLE_DEFAULTS.header;

/**
 * Быстрые периоды в шапке отчёта (ключ `report_view_quick_periods`, 15.12.2026):
 * включено — кнопки «День / Неделя / Месяц» и стрелки листания; выключено —
 * шапка как до 15.12, период задаётся фильтром. Только вид, кэш отчёта не меняет.
 */
export const REPORT_VIEW_QUICK_PERIODS_DEFAULT = false;
