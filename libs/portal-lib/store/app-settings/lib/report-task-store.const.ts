import type { PortalAppSettingOption } from '../portal-app-settings.schema';

/**
 * Режим хранилища задач группы обзвона (настройка kpi-sales
 * `report_task_store_mode`, решения владельца 18.12 и 22.12.2026):
 *  - off — задачи в базу не загружаются, «Просрочено (задачи)» отчёта и
 *    задачи дайджеста считаются из Битрикса, как раньше;
 *  - shadow — задачи загружаются и дочитываются, числа считаются обоими
 *    способами, показывается Битрикс, расхождения пишутся в журнал;
 *  - on — загрузка как у shadow, а числа берутся из базы, когда она
 *    готова и свежая (иначе — из Битрикса).
 */
export const REPORT_TASK_STORE_MODE = {
    off: 'off',
    shadow: 'shadow',
    on: 'on',
} as const;
export type ReportTaskStoreMode =
    (typeof REPORT_TASK_STORE_MODE)[keyof typeof REPORT_TASK_STORE_MODE];

export const REPORT_TASK_STORE_MODES: readonly ReportTaskStoreMode[] =
    Object.values(REPORT_TASK_STORE_MODE);

/** Варианты для админки. */
export const REPORT_TASK_STORE_MODE_OPTIONS = [
    { code: REPORT_TASK_STORE_MODE.off, name: 'Выключено' },
    {
        code: REPORT_TASK_STORE_MODE.shadow,
        name: 'Сверка (загружать и сверять, показывать Битрикс)',
    },
    {
        code: REPORT_TASK_STORE_MODE.on,
        name: 'Числа из базы (когда она готова)',
    },
] as const satisfies readonly (PortalAppSettingOption & {
    code: ReportTaskStoreMode;
})[];

export const isReportTaskStoreMode = (
    value: unknown,
): value is ReportTaskStoreMode =>
    (REPORT_TASK_STORE_MODES as readonly unknown[]).includes(value);

/** Значение настройки → режим; непонятное или пустое — выключено. */
export const resolveReportTaskStoreMode = (
    value: unknown,
): ReportTaskStoreMode =>
    isReportTaskStoreMode(value) ? value : REPORT_TASK_STORE_MODE.off;

/** Задачи загружаются в базу (режим не off). */
export const isReportTaskStoreEnabled = (mode: ReportTaskStoreMode): boolean =>
    mode !== REPORT_TASK_STORE_MODE.off;

/**
 * Как часто дочитывать изменившиеся задачи в рабочее время портала и за
 * час до его начала (настройка kpi-sales
 * `report_task_store_refresh_interval_min`, решения владельца 18.12 и
 * 22.12.2026), минут: от 5 до 1440, по умолчанию 15. Выключателя у
 * интервала нет — выключает режим.
 */
export const REPORT_TASK_STORE_REFRESH_INTERVAL = {
    default: 15,
    min: 5,
    max: 1440,
} as const;

/**
 * Значение настройки → минуты: пусто, мусор, ноль и отрицательное — 15;
 * остальное округляется и прижимается к пределам 5–1440.
 */
export const resolveReportTaskStoreRefreshIntervalMin = (
    value: unknown,
): number => {
    const limits = REPORT_TASK_STORE_REFRESH_INTERVAL;
    if (value === null || value === undefined || value === '') {
        return limits.default;
    }
    const minutes = Number(value);
    if (!Number.isFinite(minutes) || minutes <= 0) return limits.default;
    return Math.min(limits.max, Math.max(limits.min, Math.round(minutes)));
};
