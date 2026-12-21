/**
 * Запись KPI в Google-таблицу клиента (настройки kpi-sales `report_sheet_*`,
 * решение владельца 21.12.2026): пишем на НАШ лист в ИХ файле, их листы не
 * трогаем. Значения по умолчанию, пределы и разбор сырых значений — в
 * одном месте: читают ночная запись kpi-report-sales и ручки админки
 * (`@lib/kpi-sheet`). Сервер при сохранении проверяет только тип, поэтому
 * границы числа и мусор в ссылке отсекаются здесь. Чистые функции.
 */

/** Значения по умолчанию ключей `report_sheet_*`. */
export const REPORT_SHEET_DEFAULTS = {
    enabled: false,
    spreadsheet: '',
    /** Наш лист в файле клиента: двоеточие и пробел допустимы (A1 — в кавычках). */
    tabName: 'April: данные',
    todayHourly: false,
    backfillDays: 3,
} as const;

/** Сколько прошлых дней ночью перезаписывается (вчера включительно). */
export const REPORT_SHEET_BACKFILL_DAYS_LIMITS = { min: 1, max: 31 } as const;

/** Предел длины имени листа в Google Таблицах. */
export const REPORT_SHEET_TAB_NAME_MAX_LENGTH = 100;

/** ID таблицы в ссылке: `/spreadsheets/d/<ID>` (и `/spreadsheets/u/1/d/<ID>`). */
const SPREADSHEET_URL_ID_RE =
    /\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)/;

/** Голый ID таблицы: латиница, цифры, «_» и «-», не короче 20 символов. */
const SPREADSHEET_BARE_ID_RE = /^[A-Za-z0-9_-]{20,}$/;

/** Ссылка «опубликовать в интернете» (`/d/e/2PACX-…`) — не ID для API. */
const PUBLISHED_ID_PREFIX = 'e';

/**
 * Ссылка на таблицу или её ID → ID для API; пусто, мусор или ссылка
 * «опубликовать в интернете» — null («не задано»).
 */
export function parseSpreadsheetId(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const value = raw.trim();
    if (!value) return null;
    const match = SPREADSHEET_URL_ID_RE.exec(value);
    if (match) {
        return match[1] === PUBLISHED_ID_PREFIX ? null : match[1];
    }
    return SPREADSHEET_BARE_ID_RE.test(value) ? value : null;
}

/** Ссылка на таблицу по ID — для админки и журнала. */
export const spreadsheetUrlOf = (spreadsheetId: string): string =>
    `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

/** Имя листа: обрезанная строка в пределе длины; пусто — по умолчанию. */
export function resolveReportSheetTabName(raw: unknown): string {
    if (typeof raw !== 'string') return REPORT_SHEET_DEFAULTS.tabName;
    const name = raw.trim();
    if (!name || name.length > REPORT_SHEET_TAB_NAME_MAX_LENGTH) {
        return REPORT_SHEET_DEFAULTS.tabName;
    }
    return name;
}

/** Число прошлых дней: целое в пределах 1…31; мусор — по умолчанию. */
export function resolveReportSheetBackfillDays(raw: unknown): number {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        return REPORT_SHEET_DEFAULTS.backfillDays;
    }
    const days = Math.trunc(raw);
    const { min, max } = REPORT_SHEET_BACKFILL_DAYS_LIMITS;
    return Math.min(max, Math.max(min, days));
}

/** Разобранные настройки записи в таблицу портала. */
export interface ReportSheetSettings {
    /** Ночная запись включена (`report_sheet_enabled`). */
    enabled: boolean;
    /** ID таблицы из ссылки; не задано или мусор — null. */
    spreadsheetId: string | null;
    /** Что лежит в настройке как есть (показать в админке). */
    spreadsheetRaw: string;
    tabName: string;
    /** Ежечасно сегодняшние строки в рабочее время портала. */
    todayHourly: boolean;
    backfillDays: number;
}

/** Сырые значения ключей (camelCase схемы или сырой JSON портала). */
export interface ReportSheetRawValues {
    enabled: unknown;
    spreadsheet: unknown;
    tabName: unknown;
    todayHourly: unknown;
    backfillDays: unknown;
}

/** Сырые значения → настройки; булевы — только `true` (иначе выключено). */
export function resolveReportSheetSettings(
    values: ReportSheetRawValues,
): ReportSheetSettings {
    return {
        enabled: values.enabled === true,
        spreadsheetId: parseSpreadsheetId(values.spreadsheet),
        spreadsheetRaw:
            typeof values.spreadsheet === 'string'
                ? values.spreadsheet.trim()
                : '',
        tabName: resolveReportSheetTabName(values.tabName),
        todayHourly: values.todayHourly === true,
        backfillDays: resolveReportSheetBackfillDays(values.backfillDays),
    };
}

/** Ночная запись идёт: включено и таблица задана. */
export const isReportSheetActive = (settings: ReportSheetSettings): boolean =>
    settings.enabled && settings.spreadsheetId !== null;

/** Портал попадает в общий список админки: включено или таблица указана. */
export const isReportSheetConfigured = (
    settings: ReportSheetSettings,
): boolean => settings.enabled || settings.spreadsheetRaw !== '';
