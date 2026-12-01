import type { PortalAppSettingOption } from '../portal-app-settings.schema';

/**
 * Вид разбора звонка на портале (ключи `call_view_*` приложения kpi-sales):
 * как показывать разбор на странице звонка и в списке «Разборы звонков».
 * Значения по умолчанию повторяют прежний вид: всё видно, раскладка полная.
 * Данные разбора не меняются — сервер убирает лишнее из ответа при показе.
 */

/** Раскладка страницы звонка: полная (как раньше) или «от цели». */
export const CALL_VIEW_MODES = ['full', 'goal'] as const;
export type CallViewMode = (typeof CALL_VIEW_MODES)[number];

/** Кому отдавать тексты рекомендаций разбора. */
export const CALL_VIEW_RECOMMENDATIONS = ['all', 'leaders', 'none'] as const;
export type CallViewRecommendations =
    (typeof CALL_VIEW_RECOMMENDATIONS)[number];

/** Варианты раскладки для админки. */
export const CALL_VIEW_MODE_OPTIONS = [
    { code: 'full', name: 'Полный разбор (как раньше)' },
    { code: 'goal', name: 'Разбор «от цели»' },
] as const satisfies readonly (PortalAppSettingOption & {
    code: CallViewMode;
})[];

/** Варианты «кому рекомендации» для админки. */
export const CALL_VIEW_RECOMMENDATIONS_OPTIONS = [
    { code: 'all', name: 'Всем, кто открыл разбор' },
    { code: 'leaders', name: 'Только руководителям' },
    { code: 'none', name: 'Никому' },
] as const satisfies readonly (PortalAppSettingOption & {
    code: CallViewRecommendations;
})[];

/** Вид разбора звонка: раскладка и что убрать из ответа. */
export interface CallViewSettings {
    /** Раскладка страницы звонка. */
    mode: CallViewMode;
    /** Убрать все числовые оценки разбора. */
    hideScores: boolean;
    /** Убрать общий разбор по разделам разговора. */
    hideBase: boolean;
    /** Убрать блоки чек-листов «Хвост» и «5К». */
    hideChecklists: boolean;
    /** Кому отдавать тексты рекомендаций. */
    recommendations: CallViewRecommendations;
    /** Показывать ли число в сводке методики (выполнено N из M). */
    summaryNumber: boolean;
}

/** Значения по умолчанию — прежний вид разбора. */
export const CALL_VIEW_DEFAULTS: Readonly<CallViewSettings> = {
    mode: 'full',
    hideScores: false,
    hideBase: false,
    hideChecklists: false,
    recommendations: 'all',
    summaryNumber: true,
};

/** Поле вида разбора → ключ схемы настроек kpi-sales. */
export const CALL_VIEW_SETTING_KEYS = {
    mode: 'callViewMode',
    hideScores: 'callViewHideScores',
    hideBase: 'callViewHideBase',
    hideChecklists: 'callViewHideChecklists',
    recommendations: 'callViewRecommendations',
    summaryNumber: 'callViewSummaryNumber',
} as const satisfies Record<keyof CallViewSettings, string>;

export type CallViewSettingKey =
    (typeof CALL_VIEW_SETTING_KEYS)[keyof typeof CALL_VIEW_SETTING_KEYS];

/** Сохранённые значения ключей вида разбора (как их отдаёт resolve настроек). */
export type CallViewSettingValues = Partial<
    Record<CallViewSettingKey, unknown>
>;

export const isCallViewMode = (value: unknown): value is CallViewMode =>
    (CALL_VIEW_MODES as readonly unknown[]).includes(value);

export const isCallViewRecommendations = (
    value: unknown,
): value is CallViewRecommendations =>
    (CALL_VIEW_RECOMMENDATIONS as readonly unknown[]).includes(value);

/**
 * Кому рекомендации, если в настройке записано непонятное значение:
 * никому — в безопасную сторону. Не заданное значение — по умолчанию.
 */
export const CALL_VIEW_RECOMMENDATIONS_UNKNOWN: CallViewRecommendations =
    'none';

/** Флаг из настройки: не булево значение — значение по умолчанию. */
const flagOr = (raw: unknown, fallback: boolean): boolean =>
    typeof raw === 'boolean' ? raw : fallback;

/** Кому рекомендации: не задано — всем, задано непонятное — никому. */
function recommendationsOf(raw: unknown): CallViewRecommendations {
    if (raw === undefined || raw === null) {
        return CALL_VIEW_DEFAULTS.recommendations;
    }
    return isCallViewRecommendations(raw)
        ? raw
        : CALL_VIEW_RECOMMENDATIONS_UNKNOWN;
}

/**
 * Сохранённые ключи → вид разбора. Не задано, неизвестная раскладка или
 * флаг не того типа (настройку можно поправить в админке руками) —
 * значение по умолчанию, то есть прежний вид. Исключение — рекомендации:
 * записано непонятное значение — не отдаются никому.
 */
export function resolveCallViewSettings(
    values: CallViewSettingValues,
): CallViewSettings {
    const keys = CALL_VIEW_SETTING_KEYS;
    const defaults = CALL_VIEW_DEFAULTS;
    const mode = values[keys.mode];
    return {
        mode: isCallViewMode(mode) ? mode : defaults.mode,
        hideScores: flagOr(values[keys.hideScores], defaults.hideScores),
        hideBase: flagOr(values[keys.hideBase], defaults.hideBase),
        hideChecklists: flagOr(
            values[keys.hideChecklists],
            defaults.hideChecklists,
        ),
        recommendations: recommendationsOf(values[keys.recommendations]),
        summaryNumber: flagOr(
            values[keys.summaryNumber],
            defaults.summaryNumber,
        ),
    };
}
