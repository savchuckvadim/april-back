import {
    PORTAL_SESSION_VIEW_AS_WRITE_FORBIDDEN_MESSAGE,
    PortalSessionRejectReason,
} from './portal-session.const';

/**
 * Отказы PortalSessionGuard: причина (код в enforce, строка в report),
 * текст для ответа и деталь только для журнала (значения из тела в ней
 * уже очищены — см. portal-session-request.util).
 */
export interface PortalSessionRejection {
    reason: PortalSessionRejectReason;
    message: string;
    detail?: string;
}

/** Поле тела не строкой и не числом — деталь отказа. */
export const NOT_STRING_DETAIL = 'не строка и не число';

export function domainMismatch(detail: string): PortalSessionRejection {
    return {
        reason: 'domain_mismatch',
        message: 'Домен запроса не совпадает с доменом сессии',
        detail,
    };
}

export function requesterMismatch(detail: string): PortalSessionRejection {
    return {
        reason: 'requester_mismatch',
        message: 'requesterUserId запроса не совпадает с пользователем сессии',
        detail,
    };
}

/** Чужой requesterUserId на пишущей ручке (`viewAs: false`). */
export function viewAsWriteForbidden(detail: string): PortalSessionRejection {
    return {
        reason: 'requester_mismatch',
        message: PORTAL_SESSION_VIEW_AS_WRITE_FORBIDDEN_MESSAGE,
        detail: `${detail}; ручка без «Смотреть как…»`,
    };
}
