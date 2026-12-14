/** Итог проверки вебхука портала (`nestKey`). */
export const WEBHOOK_CHECK_STATUSES = [
    'ok',
    'not_admin',
    'not_set',
    'not_webhook',
    'rejected',
] as const;
export type WebhookCheckStatus = (typeof WEBHOOK_CHECK_STATUSES)[number];

/**
 * Совпадает ли `nestKey` с ключом из Laravel: same; different — после
 * выкладки бэкенд пойдёт другим вебхуком (или nestKey пуст); missing — в
 * Laravel ключа нет; unknown — Laravel не ответил.
 */
export const WEBHOOK_LEGACY_MATCHES = [
    'same',
    'different',
    'missing',
    'unknown',
] as const;
export type WebhookLegacyMatch = (typeof WEBHOOK_LEGACY_MATCHES)[number];

export const WEBHOOK_CHECK_MESSAGES: Record<WebhookCheckStatus, string> = {
    ok: 'Вебхук работает, создан администратором портала.',
    not_admin:
        'Вебхук работает, но создан не администратором — части задач (открытые линии, настройки CRM) может не хватить прав.',
    not_set: 'Вебхук (nestKey) не задан — бэкенд ходит ключом из Laravel.',
    not_webhook:
        'В nestKey не вебхук (ожидается rest/<id>/<код>) — бэкенд ходит ключом из Laravel.',
    rejected:
        'Битрикс24 не принял вебхук: удалён, создан на другом портале или у пользователя нет доступа.',
};
