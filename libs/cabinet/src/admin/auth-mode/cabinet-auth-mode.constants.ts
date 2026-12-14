/**
 * Перевод портала с вебхука на токен приложения (OAuth) — проверки перед
 * переключением. Решение владельца 14.12.2026: переключает только April
 * из админки, кнопкой с предпроверкой.
 */

/** Шаги проверки готовности, по порядку. */
export const AUTH_MODE_CHECK_STEPS = [
    'install',
    'token',
    'scopes',
    'portal_model',
    'webhook',
] as const;
export type AuthModeCheckStep = (typeof AUTH_MODE_CHECK_STEPS)[number];

/**
 * Итог шага: `ok`; `fail` — переключать нельзя; `warn` — можно, но
 * админ должен знать (например, вебхук остаётся нужен открытым линиям).
 */
export const AUTH_MODE_CHECK_STATUSES = ['ok', 'fail', 'warn'] as const;
export type AuthModeCheckStatus = (typeof AUTH_MODE_CHECK_STATUSES)[number];

/** Название шага в админке. */
export const AUTH_MODE_STEP_TITLES: Record<AuthModeCheckStep, string> = {
    install: 'Приложение установлено на портале',
    token: 'Токен приложения обновляется',
    scopes: 'У приложения все нужные права',
    portal_model: 'Через приложение видна модель портала (стадии, поля)',
    webhook: 'Вебхук портала остаётся (открытые линии, события CRM)',
};
