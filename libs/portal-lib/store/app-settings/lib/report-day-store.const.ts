import type { PortalAppSettingOption } from '../portal-app-settings.schema';

/**
 * Режим хранилища показателей KPI по дням (настройка kpi-sales
 * `report_day_store_mode`, решение владельца 14.12.2026):
 *  - off — хранилище не наполняется, отчёт считается из Битрикса;
 *  - shadow — ночная задача наполняет хранилище, отчёт считается как
 *    раньше и сверяется со счётом из хранилища (расхождения — в журнал);
 *  - on — наполнение как у shadow, а KPI-отчёт и статистика звонков берут
 *    числа из хранилища, когда дни готовы (иначе — из Битрикса).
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
        name: 'Отчёт из хранилища (когда дни готовы)',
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

/**
 * Как часто подтягивать свежие записи «ОП KPI» в рабочее время (настройка
 * kpi-sales `report_day_store_top_up_interval_min`, решение владельца
 * 22.12.2026), минут: 0 — выключено, иначе от 5 до 60; по умолчанию 10.
 */
export const REPORT_DAY_STORE_TOP_UP_INTERVAL = {
    off: 0,
    default: 10,
    min: 5,
    max: 60,
} as const;

/** Значение настройки → минуты; пусто и мусор — 10, 0 — выключено, остальное в пределах 5–60. */
export const resolveReportDayStoreTopUpIntervalMin = (
    value: unknown,
): number => {
    const limits = REPORT_DAY_STORE_TOP_UP_INTERVAL;
    if (value === null || value === undefined || value === '') {
        return limits.default;
    }
    const minutes = Number(value);
    if (!Number.isFinite(minutes)) return limits.default;
    if (minutes <= limits.off) return limits.off;
    return Math.min(limits.max, Math.max(limits.min, Math.round(minutes)));
};
