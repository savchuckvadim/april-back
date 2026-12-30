/** Чем отличаются две карты портала в одной точке. */
export const PORTAL_MAP_DIFFERENCE_KINDS = [
    /** Код есть в Laravel, в своей сборке его нет: после перехода потеряется. */
    'missing_own',
    /** Код есть только в своей сборке: переход его добавит. */
    'missing_laravel',
    /** Код есть в обеих, значения разные. */
    'changed',
] as const;
export type PortalMapDifferenceKind =
    (typeof PORTAL_MAP_DIFFERENCE_KINDS)[number];

export interface PortalMapDifference {
    kind: PortalMapDifferenceKind;
    /** Где: раздел, код сущности, код поля или стадии. */
    path: string;
    laravel: string | null;
    own: string | null;
}

/** Вебхук Laravel против `nestKey`. */
export const PORTAL_WEBHOOK_MATCHES = [
    'same',
    'different',
    'missing_own',
    'missing_laravel',
] as const;
export type PortalWebhookMatch = (typeof PORTAL_WEBHOOK_MATCHES)[number];

/** Можно ли переводить портал на свою сборку. */
export const PORTAL_SOURCE_VERDICTS = [
    'ready',
    'differs',
    'no_webhook',
    'laravel_failed',
    'own_failed',
] as const;
export type PortalSourceVerdict = (typeof PORTAL_SOURCE_VERDICTS)[number];

export interface PortalSourceCheck {
    portalId: number;
    domain: string;
    verdict: PortalSourceVerdict;
    message: string;
    /**
     * Своя сборка получилась, вебхук в `nestKey` есть. От Laravel не зависит:
     * по этому полю портал проверяют и после его выключения.
     */
    ownReady: boolean;
    /** Основной вебхук; `null` — одну из карт получить не удалось. */
    webhook: PortalWebhookMatch | null;
    /** Вебхук структуры компании (`C_REST_WEB_HOOK_URL`). */
    structureWebhook: PortalWebhookMatch | null;
    /** Сколько номеров сверено. */
    compared: number;
    differencesTotal: number;
    differences: PortalMapDifference[];
}
