/**
 * Откуда портал взялся в базе и допущен ли он к сервису — значения полей
 * `portals.source` и `portals.approval_status`.
 *
 * Пишут их установка приложения (apps/pbx: портал, которого не было в базе,
 * создаётся сам и ждёт допуска) и решение по заявке в админке. Портал,
 * заведённый в админке вручную, остаётся с умолчанием базы (`legacy`) и без
 * статуса допуска: одобрение ему не нужно.
 */

/** `portals.source`. */
export const PORTAL_SOURCE = {
    /** Заведён в админке — умолчание колонки. */
    LEGACY: 'legacy',
    /** Создан установкой приложения на неизвестный домен. */
    MARKETPLACE: 'marketplace',
} as const;
export type PortalSource = (typeof PORTAL_SOURCE)[keyof typeof PORTAL_SOURCE];

/** `portals.approval_status`; null в базе — допуск не нужен. */
export const PORTAL_APPROVAL_STATUS = {
    /** Ждёт решения April. */
    PENDING: 'pending',
    APPROVED: 'approved',
    /** Портал отключён от сервиса. */
    BLOCKED: 'blocked',
} as const;
export type PortalApprovalStatus =
    (typeof PORTAL_APPROVAL_STATUS)[keyof typeof PORTAL_APPROVAL_STATUS];
