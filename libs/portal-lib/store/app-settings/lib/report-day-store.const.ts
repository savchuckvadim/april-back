import type { PortalAppSettingOption } from '../portal-app-settings.schema';

/**
 * Режим хранилища показателей KPI по дням (настройка kpi-sales
 * `report_day_store_mode`, решение владельца 14.12.2026):
 *  - off — хранилище не наполняется, отчёт считается из Битрикса;
 *  - shadow — ночная задача наполняет хранилище, отчёт считается как
 *    раньше и сверяется со счётом из хранилища (расхождения — в журнал);
 *  - on — отчёт берёт числа из хранилища (этап 2; на этапе 1а ведёт себя
 *    как shadow).
 */
export const REPORT_DAY_STORE_MODE = {
    off: 'off',
    shadow: 'shadow',
    on: 'on',
} as const;
export type ReportDayStoreMode =
    (typeof REPORT_DAY_STORE_MODE)[keyof typeof REPORT_DAY_STORE_MODE];

export const REPORT_DAY_STORE_MODES: readonly ReportDayStoreMode[] =
    Object.values(REPORT_DAY_STORE_MODE);

/** Варианты для админки. */
export const REPORT_DAY_STORE_MODE_OPTIONS = [
    { code: REPORT_DAY_STORE_MODE.off, name: 'Выключено' },
    {
        code: REPORT_DAY_STORE_MODE.shadow,
        name: 'Сверка (наполнять и сверять)',
    },
    {
        code: REPORT_DAY_STORE_MODE.on,
        name: 'Отчёт из хранилища (пока как сверка)',
    },
] as const satisfies readonly (PortalAppSettingOption & {
    code: ReportDayStoreMode;
})[];

export const isReportDayStoreMode = (
    value: unknown,
): value is ReportDayStoreMode =>
    (REPORT_DAY_STORE_MODES as readonly unknown[]).includes(value);

/** Значение настройки → режим; непонятное или пустое — выключено. */
export const resolveReportDayStoreMode = (
    value: unknown,
): ReportDayStoreMode =>
    isReportDayStoreMode(value) ? value : REPORT_DAY_STORE_MODE.off;

/** Хранилище наполняется (режим не off). */
export const isReportDayStoreEnabled = (mode: ReportDayStoreMode): boolean =>
    mode !== REPORT_DAY_STORE_MODE.off;
