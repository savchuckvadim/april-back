/**
 * Статусы установки приложения (`marketplace_installs.install_status`) и
 * шаги, на которых она падает (`error_step`). Пишут их установка в apps/pbx
 * и воркер сущностей в apps/pbx-install, читает — сводка подключения.
 */
export const MARKETPLACE_INSTALL_STATUS = {
    PENDING: 'pending',
    TOKENS_STORED: 'tokens_stored',
    EVENTS_BOUND: 'events_bound',
    PLACEMENTS_BOUND: 'placements_bound',
    BX_FINISHED: 'bx_finished',
    PROVISIONING: 'provisioning',
    INSTALLED: 'installed',
    ERROR: 'error',
} as const;
export type MarketplaceInstallStatusCode =
    (typeof MARKETPLACE_INSTALL_STATUS)[keyof typeof MARKETPLACE_INSTALL_STATUS];

/** Шаги установки, которые попадают в `error_step`. */
export const MARKETPLACE_INSTALL_ERROR_STEPS = [
    'tokens',
    'events',
    'smart_scenarios',
    'finish',
    /** Установка полей, смарт-процессов и справочников (apps/pbx-install). */
    'provisioning',
] as const;
export type MarketplaceInstallErrorStep =
    (typeof MARKETPLACE_INSTALL_ERROR_STEPS)[number];

export function isMarketplaceInstallErrorStep(
    value: string | null,
): value is MarketplaceInstallErrorStep {
    return (
        value !== null &&
        (MARKETPLACE_INSTALL_ERROR_STEPS as readonly string[]).includes(value)
    );
}

/** Причина компонента «сущности»: портал ещё не одобрен (`reason_code`). */
export const COMPONENT_REASON_AWAITING_APPROVAL = 'awaiting_approval';
