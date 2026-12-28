import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthModuleOptions } from '../../../config/auth.config';
import { AuthTokenService } from '../../../services/auth-token.service';
import { AuthJwtPayload } from '../../../types/auth-user.interface';
import { Role } from '../../../types/role.enum';
import {
    PORTAL_SESSION_ENFORCE_KEY,
    PORTAL_SESSION_VENDOR_KEY,
    PORTAL_SESSION_VIEW_AS_KEY,
    PortalSessionGuardMode,
} from '../../portal-session.const';
import {
    PortalSessionGuard,
    PortalSessionRequest,
} from '../../portal-session.guard';
import { PortalSessionViewAsCheck } from '../../portal-session-view-as.port';

/**
 * Общие заготовки спек PortalSessionGuard: ключ сессии, опции режима,
 * контекст запроса и сборка guard'а с подменами.
 */

export const DOMAIN = 'april.bitrix24.ru';

export const CLIENT: AuthJwtPayload = {
    sub: `portal:${DOMAIN}:447`,
    login: `447@${DOMAIN}`,
    role: Role.CLIENT,
    domain: DOMAIN,
    bitrixUserId: '447',
    isAdmin: false,
};

/** Тело «от себя»: домен в другом регистре, id — владелец ключа. */
export const OWN_BODY = { domain: 'April.Bitrix24.ru', requesterUserId: '447' };

/** Тело «Смотреть как…»: свой портал, чужой сотрудник. */
export const VIEW_AS_BODY = { ...OWN_BODY, requesterUserId: '99' };

export const buildOptions = (
    guardMode: PortalSessionGuardMode,
): AuthModuleOptions => ({
    enabled: true,
    jwt: { secret: 's', expiresIn: '1h' },
    superUser: { login: 'su', passwordHash: 'x' },
    publicPaths: [],
    portalSession: { guardMode },
});

export interface GuardRequestInit {
    authorization?: string;
    body?: Record<string, unknown>;
}

export const makeContext = (
    init: GuardRequestInit,
): { ctx: ExecutionContext; request: PortalSessionRequest } => {
    const request = {
        headers: init.authorization
            ? { authorization: init.authorization }
            : {},
        body: init.body ?? {},
        method: 'POST',
        originalUrl: '/api/ai-analytics/settings/save',
    } as unknown as PortalSessionRequest;
    const ctx = {
        switchToHttp: () => ({ getRequest: () => request }),
        getHandler: () => () => undefined,
        getClass: () => class {},
    } as unknown as ExecutionContext;
    return { ctx, request };
};

export interface GuardSetup {
    /** Что вернёт проверка ключа (или бросит — невалидный ключ). */
    verify?: () => AuthJwtPayload;
    /** Ручка помечена `@PortalSessionProtected({ enforce: true })`. */
    enforced?: boolean;
    /** Порт «Смотреть как…»; не задан — приложение порт не дало. */
    viewAs?: PortalSessionViewAsCheck;
    /** Ручка помечена `@PortalSessionProtected({ viewAs: false })`. */
    viewAsClosed?: boolean;
    /** Ручка помечена `@PortalSessionProtected({ vendor: true })`. */
    vendor?: boolean;
    /** Guard без Reflector (в Nest так не бывает — проверка отказа). */
    noReflector?: boolean;
}

export const makeGuard = (
    mode: PortalSessionGuardMode,
    setup: GuardSetup = {},
) => {
    const verify = jest.fn(setup.verify ?? (() => CLIENT));
    const meta: Record<string, boolean> = {
        ...(setup.enforced ? { [PORTAL_SESSION_ENFORCE_KEY]: true } : {}),
        ...(setup.viewAsClosed ? { [PORTAL_SESSION_VIEW_AS_KEY]: false } : {}),
        ...(setup.vendor ? { [PORTAL_SESSION_VENDOR_KEY]: true } : {}),
    };
    // Как Reflector Nest: пометки ручки по ключу, без пометки — undefined.
    const reflector = setup.noReflector
        ? undefined
        : ({
              getAllAndOverride: jest.fn((key: string) => meta[key]),
          } as unknown as Reflector);
    const guard = new PortalSessionGuard(
        { verify } as unknown as AuthTokenService,
        buildOptions(mode),
        reflector,
        setup.viewAs,
    );
    return { guard, verify };
};

/** Порт с заданным ответом (или ошибкой) и счётчиком вызовов. */
export const makeViewAs = (
    answer: boolean | Error,
): { canViewAs: jest.Mock<Promise<boolean>, [string, string]> } => ({
    canViewAs: jest.fn<Promise<boolean>, [string, string]>(() =>
        answer instanceof Error
            ? Promise.reject(answer)
            : Promise.resolve(answer),
    ),
});

/**
 * Порт с произвольным поведением — то, что тип запрещает, а заглушка или
 * чужая реализация может: truthy не-boolean, синхронный throw.
 */
export const makeRawViewAs = (
    impl: () => unknown,
): {
    canViewAs: jest.Mock<unknown, [string, string]>;
    port: PortalSessionViewAsCheck;
} => {
    const canViewAs = jest.fn<unknown, [string, string]>(impl);
    return {
        canViewAs,
        port: { canViewAs } as unknown as PortalSessionViewAsCheck,
    };
};
