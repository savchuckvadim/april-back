import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { ApiForbiddenResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
    PORTAL_SESSION_ENFORCE_KEY,
    PORTAL_SESSION_VENDOR_KEY,
    PORTAL_SESSION_VIEW_AS_KEY,
} from './portal-session.const';
import { PortalSessionGuard } from './portal-session.guard';

export const PORTAL_SESSION_UNAUTHORIZED_DESCRIPTION =
    'Нет или просрочен portal-context токен (Bearer) — получите его через ' +
    'POST auth/portal-session. В режиме PORTAL_SESSION_GUARD_MODE=report ' +
    'запрос пропускается с записью в лог, в enforce — отклоняется.';

export const PORTAL_SESSION_ENFORCED_UNAUTHORIZED_DESCRIPTION =
    'Нет или просрочен portal-context токен (Bearer) — получите его через ' +
    'POST auth/portal-session. Ручка проверяется всегда, независимо от ' +
    'PORTAL_SESSION_GUARD_MODE.';

export const PORTAL_SESSION_FORBIDDEN_DESCRIPTION =
    'Токен другого портала или пользователя: domain или requesterUserId ' +
    'запроса не совпадают с сессией.';

export const PORTAL_SESSION_VIEW_AS_FORBIDDEN_DESCRIPTION =
    `${PORTAL_SESSION_FORBIDDEN_DESCRIPTION} Ручка пишет, поэтому в режиме ` +
    '«Смотреть как…» закрыта: чужой requesterUserId отклоняется и у ' +
    'суперпользователя вендора.';

export interface PortalSessionProtectedOptions {
    /** Проверять всегда, даже в режиме off/report (ручки без права на дыру). */
    enforce?: boolean;
    /**
     * `false` — ручка пишет (БД, Битрикс, сообщения), «Смотреть как…» на ней
     * закрыт: чужой requesterUserId отклоняется без вопроса к порту, с
     * понятным текстом. По умолчанию открыт — для читающих ручек.
     */
    viewAs?: boolean;
    /**
     * `true` — ручкой пользуются и сотрудники портала, и админка: Bearer
     * суперпользователя вендора проходит, портал запроса с ним не
     * сверяется. По умолчанию такой токен отклоняется (`wrong_role`).
     */
    vendor?: boolean;
}

/**
 * Одна пометка на мутирующую ручку: guard portal-context сессии плюс
 * описания 401/403 в Swagger. Ставится на метод контроллера (или на
 * класс, если защищены все ручки).
 */
export function PortalSessionProtected(
    options: PortalSessionProtectedOptions = {},
): MethodDecorator & ClassDecorator {
    const enforce = options.enforce === true;
    const viewAsClosed = options.viewAs === false;
    const vendorOpen = options.vendor === true;
    return applyDecorators(
        ...(enforce ? [SetMetadata(PORTAL_SESSION_ENFORCE_KEY, true)] : []),
        ...(viewAsClosed
            ? [SetMetadata(PORTAL_SESSION_VIEW_AS_KEY, false)]
            : []),
        ...(vendorOpen ? [SetMetadata(PORTAL_SESSION_VENDOR_KEY, true)] : []),
        UseGuards(PortalSessionGuard),
        ApiUnauthorizedResponse({
            description: enforce
                ? PORTAL_SESSION_ENFORCED_UNAUTHORIZED_DESCRIPTION
                : PORTAL_SESSION_UNAUTHORIZED_DESCRIPTION,
        }),
        ApiForbiddenResponse({
            description: viewAsClosed
                ? PORTAL_SESSION_VIEW_AS_FORBIDDEN_DESCRIPTION
                : PORTAL_SESSION_FORBIDDEN_DESCRIPTION,
        }),
    );
}
