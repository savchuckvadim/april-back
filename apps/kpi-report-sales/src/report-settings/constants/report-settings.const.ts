/**
 * Ключ строки настроек пользователя в report_settings — Bitrix ID
 * (колонка bxUserId, INT): целое от 1 до 2³¹ − 1. Ноль и отрицательные
 * заняты строками-сентинелями портала (конфиг планов — 0, отметка первого
 * переноса планов — −1, журнал старых сохранений планов — −3): ни фильтр,
 * ни UI-настройки пользователя их не достигают — иначе запрос с таким
 * userId перезаписал бы чужую строку.
 */
export const REPORT_SETTINGS_USER_ID_MIN = 1;
export const REPORT_SETTINGS_USER_ID_MAX = 2_147_483_647;

/** Bitrix ID пользователя годится ключом строки настроек пользователя. */
export const isReportSettingsUserId = (value: unknown): value is number =>
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= REPORT_SETTINGS_USER_ID_MIN &&
    value <= REPORT_SETTINGS_USER_ID_MAX;

/** Ответ на userId вне пределов (вторая линия после DTO). */
export const REPORT_SETTINGS_USER_ID_MESSAGE =
    `userId — Bitrix ID пользователя: целое от ${REPORT_SETTINGS_USER_ID_MIN} ` +
    `до ${REPORT_SETTINGS_USER_ID_MAX}.`;
