import {
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Inject,
    Injectable,
    Logger,
    Optional,
    UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { AUTH_OPTIONS } from '../config/auth.constants';
import { AuthModuleOptions } from '../config/auth.config';
import { AuthTokenService } from '../services/auth-token.service';
import { AuthJwtPayload, AuthUser } from '../types/auth-user.interface';
import { Role } from '../types/role.enum';
import {
    PORTAL_SESSION_ENFORCE_KEY,
    PortalSessionGuardMode,
    PortalSessionRejectReason,
} from './portal-session.const';
import {
    PORTAL_SESSION_VIEW_AS_CHECK,
    type PortalSessionViewAsCheck,
} from './portal-session-view-as.port';

/** Запрос с portal-context сессией: guard кладёт payload в `user`. */
export interface PortalSessionRequest extends Request {
    user?: AuthUser;
}

interface PortalSessionRejection {
    reason: PortalSessionRejectReason;
    message: string;
    detail?: string;
}

/** Итог проверки ключа, роли и домена — до сверки requesterUserId. */
type SessionCheck =
    | { ok: true; user: AuthJwtPayload }
    | { ok: false; rejection: PortalSessionRejection };

/**
 * Guard мутирующих ручек, принимающих `domain` и `requesterUserId` в теле:
 * запрос обязан нести portal-context Bearer (выдан PortalSessionService
 * или сессией маркетплейса), а тело — совпадать с сессией: домен с
 * доменом токена, requesterUserId — с Bitrix-id токена. Так подменить
 * тело от имени руководителя нельзя (вопрос владельцу A3, вариант 1).
 *
 * «Смотреть как…»: чужой requesterUserId допустим, только если приложение
 * дало порт {@link PORTAL_SESSION_VIEW_AS_CHECK} и порт подтвердил право
 * владельца ключа (суперпользователь вендора на портале). Порт
 * спрашивается после проверок ключа, роли и домена и только при
 * несовпадении; нет порта, ответ не true или ошибка — прежний отказ
 * `requester_mismatch`. В `request.user` всегда владелец ключа.
 *
 * Режим — `AuthModuleOptions.portalSession.guardMode`
 * (`PORTAL_SESSION_GUARD_MODE`): off / report / enforce, см.
 * portal-session.const. Проверка не зависит от AUTH_ENABLED: как и
 * PortalSessionGuard маркетплейса, при выключенной общей авторизации
 * сессионные ручки открытыми быть не должны.
 *
 * Ручка с `@PortalSessionProtected({ enforce: true })` проверяется всегда,
 * в любом режиме: так помечаются ручки, которые нельзя оставить открытыми
 * ни на время выкатки (прокси Битрикса от имени портала).
 */
@Injectable()
export class PortalSessionGuard implements CanActivate {
    private readonly logger = new Logger(PortalSessionGuard.name);

    constructor(
        private readonly tokens: AuthTokenService,
        @Inject(AUTH_OPTIONS) private readonly options: AuthModuleOptions,
        @Optional() private readonly reflector?: Reflector,
        @Optional()
        @Inject(PORTAL_SESSION_VIEW_AS_CHECK)
        private readonly viewAs?: PortalSessionViewAsCheck,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const mode = this.modeFor(context);
        if (mode === 'off') return true;

        const request = context
            .switchToHttp()
            .getRequest<PortalSessionRequest>();
        const rejection = await this.inspect(request);
        if (!rejection) return true;

        if (mode === 'report') {
            this.logger.warn(
                `portal-session (report): ${rejection.reason} — ` +
                    routeOf(request) +
                    (rejection.detail ? ` (${rejection.detail})` : ''),
            );
            return true;
        }
        throw rejection.reason === 'missing_token' ||
            rejection.reason === 'invalid_token'
            ? new UnauthorizedException(rejection.message)
            : new ForbiddenException(rejection.message);
    }

    /** Режим проверки: пометка ручки «всегда проверять» главнее окружения. */
    private modeFor(context: ExecutionContext): PortalSessionGuardMode {
        const enforced = this.reflector?.getAllAndOverride<boolean>(
            PORTAL_SESSION_ENFORCE_KEY,
            [context.getHandler(), context.getClass()],
        );
        return enforced === true
            ? 'enforce'
            : this.options.portalSession.guardMode;
    }

    /** null — запрос прошёл (user положен в request); иначе причина отказа. */
    private async inspect(
        request: PortalSessionRequest,
    ): Promise<PortalSessionRejection | null> {
        const session = this.verifySession(request);
        if (!session.ok) return session.rejection;
        const { user } = session;

        const requester = stringField(bodyOf(request), 'requesterUserId');
        if (
            requester !== null &&
            requester !== user.bitrixUserId &&
            !(await this.allowsViewAs(user, requester, request))
        ) {
            return {
                reason: 'requester_mismatch',
                message:
                    'requesterUserId запроса не совпадает с пользователем сессии',
                detail: `${requester} ≠ ${user.bitrixUserId ?? 'в токене нет пользователя'}`,
            };
        }
        request.user = user;
        return null;
    }

    /** Ключ, роль и домен тела — в прежнем порядке, без обращения к порту. */
    private verifySession(request: PortalSessionRequest): SessionCheck {
        const reject = (rejection: PortalSessionRejection): SessionCheck => ({
            ok: false,
            rejection,
        });
        const [type, token] = request.headers.authorization?.split(' ') ?? [];
        if (type !== 'Bearer' || !token) {
            return reject({
                reason: 'missing_token',
                message:
                    'Нужен portal-context токен (Bearer) — получите его через POST auth/portal-session',
            });
        }
        let user: AuthJwtPayload;
        try {
            user = this.tokens.verify(token);
        } catch {
            return reject({
                reason: 'invalid_token',
                message:
                    'Невалидный или просроченный portal-context токен — переоткройте приложение из Битрикс24',
            });
        }
        if (user.role !== Role.CLIENT) {
            return reject({
                reason: 'wrong_role',
                message:
                    'Ручка доступна только portal-context сессии (role=CLIENT)',
            });
        }
        const domain = stringField(bodyOf(request), 'domain');
        if (
            domain !== null &&
            (user.domain === undefined ||
                domain.toLowerCase() !== user.domain.toLowerCase())
        ) {
            return reject({
                reason: 'domain_mismatch',
                message: 'Домен запроса не совпадает с доменом сессии',
                detail: `${domain} ≠ ${user.domain ?? 'в токене нет домена'}`,
            });
        }
        return { ok: true, user };
    }

    /**
     * «Смотреть как…»: порт приложения решает, вправе ли владелец ключа
     * смотреть за `requester`. Без порта, без домена или пользователя в
     * ключе, при ответе не true и при ошибке порта — нельзя (отказ в
     * безопасную сторону).
     */
    private async allowsViewAs(
        user: AuthJwtPayload,
        requester: string,
        request: PortalSessionRequest,
    ): Promise<boolean> {
        const { domain, bitrixUserId } = user;
        if (
            !this.viewAs ||
            domain === undefined ||
            bitrixUserId === undefined
        ) {
            return false;
        }
        let answer: unknown;
        try {
            answer = await this.viewAs.canViewAs(domain, bitrixUserId);
        } catch (error) {
            this.logger.warn(
                `portal-session: проверка «Смотреть как…» не ответила, ` +
                    `отказ — ${routeOf(request)} (${errorText(error)})`,
            );
            return false;
        }
        if (answer !== true) return false;
        this.logger.log(
            `portal-session: суперпользователь ${bitrixUserId} смотрит как ` +
                `${requester} — ${routeOf(request)}`,
        );
        return true;
    }
}

/** «METHOD url» запроса для строк журнала. */
function routeOf(request: Request): string {
    return `${request.method} ${request.originalUrl ?? request.url}`;
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function bodyOf(request: Request): Record<string, unknown> {
    const body: unknown = request.body;
    return body && typeof body === 'object'
        ? (body as Record<string, unknown>)
        : {};
}

/** Строковое поле тела (число приводится к строке); null — поля нет. */
function stringField(
    body: Record<string, unknown>,
    key: string,
): string | null {
    const value = body[key];
    if (typeof value === 'string') return value;
    if (typeof value === 'number') return String(value);
    return null;
}
