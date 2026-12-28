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
    PORTAL_SESSION_VENDOR_KEY,
    PORTAL_SESSION_VIEW_AS_KEY,
    PortalSessionGuardMode,
} from './portal-session.const';
import {
    domainMismatch,
    NOT_STRING_DETAIL,
    type PortalSessionRejection,
    requesterMismatch,
    viewAsWriteForbidden,
} from './portal-session-rejection';
import {
    bodyField,
    bodyOf,
    errorText,
    isDigitsId,
    logDomain,
    logId,
    oneLine,
    routeOf,
} from './portal-session-request.util';
import {
    PORTAL_SESSION_VIEW_AS_CHECK,
    type PortalSessionViewAs,
    type PortalSessionViewAsCheck,
} from './portal-session-view-as.port';

/**
 * Запрос с portal-context сессией: guard кладёт payload ключа в `user`, а
 * при пропуске «Смотреть как…» — ещё и факт режима (кто смотрит и за кого).
 */
export interface PortalSessionRequest extends Request {
    user?: AuthUser;
    portalSessionViewAs?: PortalSessionViewAs;
}

/** Итог проверки ключа, роли и домена — до сверки requesterUserId. */
type SessionCheck =
    | { ok: true; user: AuthJwtPayload; body: Record<string, unknown> }
    | { ok: false; rejection: PortalSessionRejection };

/**
 * Guard мутирующих ручек, принимающих `domain` и `requesterUserId` в теле:
 * запрос обязан нести portal-context Bearer (выдан PortalSessionService
 * или сессией маркетплейса), а тело — совпадать с сессией: домен с
 * доменом токена, requesterUserId — с Bitrix-id токена. Так подменить
 * тело от имени руководителя нельзя (вопрос владельцу A3, вариант 1).
 * Поле тела не строкой и не числом (объект, массив, boolean) — несовпадение.
 *
 * «Смотреть как…» — режим только для чтения. Чужой requesterUserId
 * допустим, если: ручка не помечена `viewAs: false` (пишущие ручки), в
 * теле есть строковый `domain` (сверен с ключом), requesterUserId — цифры,
 * приложение дало порт {@link PORTAL_SESSION_VIEW_AS_CHECK} и порт ответил
 * строго `true` про владельца ключа. Порт спрашивается после проверок
 * ключа, роли и домена и только при несовпадении; иначе (и при ошибке
 * порта) — отказ `requester_mismatch`. В `request.user` всегда владелец
 * ключа, в `request.portalSessionViewAs` — факт режима.
 *
 * Режим — `AuthModuleOptions.portalSession.guardMode`
 * (`PORTAL_SESSION_GUARD_MODE`): off / report / enforce, см.
 * portal-session.const. Проверка не зависит от AUTH_ENABLED: как и
 * PortalSessionGuard маркетплейса, при выключенной общей авторизации
 * сессионные ручки открытыми быть не должны.
 *
 * Ручка с `@PortalSessionProtected({ vendor: true })` принимает и вход
 * админки: Bearer суперпользователя вендора проходит без сверки портала.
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
        const rejection = await this.inspect(
            request,
            this.viewAsOpenFor(context),
            this.metaOf(PORTAL_SESSION_VENDOR_KEY, context) === true,
        );
        if (!rejection) return true;

        if (mode === 'report') {
            this.warn(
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
        return this.metaOf(PORTAL_SESSION_ENFORCE_KEY, context) === true
            ? 'enforce'
            : this.options.portalSession.guardMode;
    }

    /**
     * «Смотреть как…» на ручке: без Reflector пометку `viewAs: false`
     * прочитать нельзя — считаем закрытым (отказ в безопасную сторону).
     */
    private viewAsOpenFor(context: ExecutionContext): boolean {
        return (
            this.reflector !== undefined &&
            this.metaOf(PORTAL_SESSION_VIEW_AS_KEY, context) !== false
        );
    }

    /** Пометка ручки (метод главнее класса); без Reflector — нет пометок. */
    private metaOf(
        key: string,
        context: ExecutionContext,
    ): boolean | undefined {
        return this.reflector?.getAllAndOverride<boolean | undefined>(key, [
            context.getHandler(),
            context.getClass(),
        ]);
    }

    /** null — запрос прошёл (user положен в request); иначе причина отказа. */
    private async inspect(
        request: PortalSessionRequest,
        viewAsOpen: boolean,
        vendorOpen: boolean,
    ): Promise<PortalSessionRejection | null> {
        const session = this.verifySession(request, vendorOpen);
        if (!session.ok) return session.rejection;
        const { user, body } = session;
        if (user.role === Role.SUPER_USER) {
            request.user = user;
            return null;
        }

        const requester = bodyField(body, 'requesterUserId');
        if (requester.kind === 'invalid') {
            return requesterMismatch(`requesterUserId ${NOT_STRING_DETAIL}`);
        }
        if (
            requester.kind === 'text' &&
            requester.value !== user.bitrixUserId
        ) {
            const detail = `${logId(requester.value)} ≠ ${user.bitrixUserId ?? 'в токене нет пользователя'}`;
            if (!viewAsOpen) return viewAsWriteForbidden(detail);
            const viewAs = await this.viewAsOf(
                user,
                requester.value,
                body,
                request,
            );
            if (!viewAs) return requesterMismatch(detail);
            request.portalSessionViewAs = viewAs;
        }
        request.user = user;
        return null;
    }

    /** Ключ, роль и домен тела — в прежнем порядке, без обращения к порту. */
    private verifySession(
        request: PortalSessionRequest,
        vendorOpen: boolean,
    ): SessionCheck {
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
        if (vendorOpen && user.role === Role.SUPER_USER) {
            return { ok: true, user, body: bodyOf(request) };
        }
        if (user.role !== Role.CLIENT) {
            return reject({
                reason: 'wrong_role',
                message:
                    'Ручка доступна только portal-context сессии (role=CLIENT)',
            });
        }
        const body = bodyOf(request);
        const domain = bodyField(body, 'domain');
        if (domain.kind === 'invalid') {
            return reject(domainMismatch(`domain ${NOT_STRING_DETAIL}`));
        }
        if (
            domain.kind === 'text' &&
            (user.domain === undefined ||
                domain.value.toLowerCase() !== user.domain.toLowerCase())
        ) {
            return reject(
                domainMismatch(
                    `${logDomain(domain.value)} ≠ ${user.domain ?? 'в токене нет домена'}`,
                ),
            );
        }
        return { ok: true, user, body };
    }

    /**
     * Факт «Смотреть как…», если его можно признать: строковый domain в
     * теле (уже сверен с ключом), домен и пользователь в ключе,
     * requesterUserId — цифры, порт ответил строго `true`. Иначе null;
     * ошибка порта (и синхронная) — null с предупреждением в журнале.
     */
    private async viewAsOf(
        user: AuthJwtPayload,
        viewedUserId: string,
        body: Record<string, unknown>,
        request: PortalSessionRequest,
    ): Promise<PortalSessionViewAs | null> {
        const { domain, bitrixUserId: actorUserId } = user;
        if (
            !this.viewAs ||
            domain === undefined ||
            actorUserId === undefined ||
            typeof body.domain !== 'string' ||
            !isDigitsId(viewedUserId)
        ) {
            return null;
        }
        let answer: unknown;
        try {
            answer = await this.viewAs.canViewAs(domain, actorUserId);
        } catch (error) {
            this.warn(
                `portal-session: проверка «Смотреть как…» не ответила, ` +
                    `отказ — ${routeOf(request)} (${errorText(error)})`,
            );
            return null;
        }
        if (answer !== true) return null;
        this.logger.log(
            oneLine(
                `portal-session: суперпользователь ${actorUserId} смотрит как ` +
                    `${logId(viewedUserId)} — ${routeOf(request)}`,
            ),
        );
        return { domain, actorUserId, viewedUserId };
    }

    /** Предупреждение в журнал одной строкой. */
    private warn(text: string): void {
        this.logger.warn(oneLine(text));
    }
}
