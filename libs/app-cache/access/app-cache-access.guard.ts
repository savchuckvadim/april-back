import {
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Injectable,
    Logger,
    UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { type AuthJwtPayload, AuthTokenService, Role } from '@lib/auth';
import {
    APRIL_INTERNAL_KEY_HEADER,
    checkInternalKey,
    readInternalApiKey,
} from '@lib/core/internal-key';
import {
    APP_CACHE_FRAME_ACCESS_KEY,
    APP_CACHE_FRAME_REJECTIONS,
    APP_CACHE_INVALID_TOKEN_MESSAGE,
    APP_CACHE_NO_CREDENTIALS_MESSAGE,
    APP_CACHE_SERVICE_ONLY_MESSAGE,
} from './app-cache-access.const';
import { frameAccessRejection } from './app-cache-frame-policy';

/** Тело запроса объектом; иное (нет тела, массив строкой) — пустой объект. */
const bodyOf = (request: Request): Record<string, unknown> => {
    const body: unknown = request.body;
    return body && typeof body === 'object' && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
};

/** Bearer из заголовка Authorization; нет — null. */
const bearerOf = (request: Request): string | null => {
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    return type === 'Bearer' && token ? token : null;
};

/**
 * Guard ручек `/app-cache/*` (правила — app-cache-access.const).
 *
 * Порядок: верный служебный ключ → пропуск; Bearer суперпользователя →
 * пропуск; Bearer сессии портала → только ручки фрейма и только личная
 * настройка владельца сессии; остальное — 401 (нечем войти, токен не
 * прошёл проверку) или 403.
 *
 * Проверка безусловная: выключатели AUTH_ENABLED, PORTAL_SESSION_GUARD_MODE
 * и APRIL_INTERNAL_GUARD_MODE её не ослабляют. Пользователя из
 * `request.user` guard не берёт — его мог положить чужой guard; токен
 * проверяется здесь же. Ключ на сервере не задан — служебный ключ не
 * подходит никому.
 */
@Injectable()
export class AppCacheAccessGuard implements CanActivate {
    private readonly logger = new Logger(AppCacheAccessGuard.name);

    constructor(
        private readonly tokens: AuthTokenService,
        private readonly reflector: Reflector,
    ) {}

    canActivate(context: ExecutionContext): boolean {
        const request = context.switchToHttp().getRequest<Request>();
        const keyHeader = request.headers[APRIL_INTERNAL_KEY_HEADER];
        if (
            keyHeader !== undefined &&
            checkInternalKey(keyHeader, readInternalApiKey()) === null
        ) {
            return true;
        }

        const token = bearerOf(request);
        if (!token) {
            // присланный ключ не подошёл — это отказ, а не «нечем войти»
            if (keyHeader !== undefined) {
                throw new ForbiddenException(APP_CACHE_SERVICE_ONLY_MESSAGE);
            }
            throw new UnauthorizedException(APP_CACHE_NO_CREDENTIALS_MESSAGE);
        }

        const subject = this.verify(token);
        if (subject.role === Role.SUPER_USER) return true;
        if (subject.role !== Role.CLIENT || !this.isFrameRoute(context)) {
            throw new ForbiddenException(APP_CACHE_SERVICE_ONLY_MESSAGE);
        }

        const rejection = frameAccessRejection(subject, bodyOf(request));
        if (rejection === null) return true;

        this.logger.warn(
            `app-cache: отказ сессии портала ${subject.domain ?? '—'} ` +
                `(пользователь ${subject.bitrixUserId ?? '—'}): ${rejection} — ` +
                `${request.method} ${request.originalUrl ?? request.url}`,
        );
        throw new ForbiddenException(APP_CACHE_FRAME_REJECTIONS[rejection]);
    }

    private verify(token: string): AuthJwtPayload {
        try {
            return this.tokens.verify(token);
        } catch {
            throw new UnauthorizedException(APP_CACHE_INVALID_TOKEN_MESSAGE);
        }
    }

    /** Ручка помечена для фрейма (метод главнее класса). */
    private isFrameRoute(context: ExecutionContext): boolean {
        return (
            this.reflector.getAllAndOverride<boolean | undefined>(
                APP_CACHE_FRAME_ACCESS_KEY,
                [context.getHandler(), context.getClass()],
            ) === true
        );
    }
}
