import {
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Inject,
    Injectable,
    Logger,
    PayloadTooLargeException,
    UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import {
    AUTH_OPTIONS,
    type AuthJwtPayload,
    type AuthModuleOptions,
    AuthTokenService,
    isDevInsecureAuthSecret,
    Role,
} from '@lib/auth';
import {
    APRIL_INTERNAL_KEY_HEADER,
    checkInternalKey,
    readInternalApiKey,
} from '@lib/core/internal-key';
import {
    APP_CACHE_DEV_SECRET_ERROR,
    APP_CACHE_FRAME_ACCESS_KEY,
    APP_CACHE_FRAME_REJECTIONS,
    APP_CACHE_INVALID_TOKEN_MESSAGE,
    APP_CACHE_NO_CREDENTIALS_MESSAGE,
    APP_CACHE_SERVICE_ONLY_MESSAGE,
} from './app-cache-access.const';
import { frameAccessRejection } from './app-cache-frame-policy';

/** Bearer: схема без учёта регистра (RFC 7235), токен — одно слово. */
const BEARER_PATTERN = /^bearer\s+(\S+)$/i;

/** Тело запроса объектом; иное (нет тела, массив строкой) — пустой объект. */
const bodyOf = (request: Request): Record<string, unknown> => {
    const body: unknown = request.body;
    return body && typeof body === 'object' && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
};

/** Bearer из заголовка Authorization; нет — null. */
const bearerOf = (request: Request): string | null =>
    BEARER_PATTERN.exec(request.headers.authorization?.trim() ?? '')?.[1] ??
    null;

/** Присланный служебный ключ; пустой заголовок — ключа нет. */
const providedKeyOf = (request: Request): string | null => {
    const header = request.headers[APRIL_INTERNAL_KEY_HEADER];
    const value = Array.isArray(header) ? header[0] : header;
    return value ? value : null;
};

/**
 * Guard ручек `/app-cache/*` (правила — app-cache-access.const).
 *
 * Порядок: верный служебный ключ → пропуск; Bearer суперпользователя →
 * пропуск; Bearer сессии портала → только ручки фрейма и только личная
 * настройка владельца сессии; остальное — 401 (нечем войти, токен не
 * прошёл проверку), 413 (настройка слишком большая) или 403.
 *
 * Проверка безусловная: выключатели AUTH_ENABLED, PORTAL_SESSION_GUARD_MODE
 * и APRIL_INTERNAL_GUARD_MODE её не ослабляют. Пользователя из
 * `request.user` guard не берёт — его мог положить чужой guard; токен
 * проверяется здесь же. Ключ на сервере не задан — служебный ключ не
 * подходит никому.
 *
 * На проде (NODE_ENV=production) с подписью запасным секретом разработки
 * токен суперпользователя не пускается: такой токен может выпустить любой.
 * Причина пишется в журнал один раз при создании guard'а (в приложении он
 * один); ответ — общий 403, по нему о настройке сервера не узнать.
 */
@Injectable()
export class AppCacheAccessGuard implements CanActivate {
    private readonly logger = new Logger(AppCacheAccessGuard.name);

    /** Токен суперпользователя даёт служебный доступ. */
    private readonly superUserTokens: boolean;

    constructor(
        private readonly tokens: AuthTokenService,
        private readonly reflector: Reflector,
        @Inject(AUTH_OPTIONS) options: AuthModuleOptions,
    ) {
        const insecure =
            process.env.NODE_ENV === 'production' &&
            isDevInsecureAuthSecret(options.jwt.secret);
        this.superUserTokens = !insecure;
        if (insecure) this.logger.error(APP_CACHE_DEV_SECRET_ERROR);
    }

    canActivate(context: ExecutionContext): boolean {
        const request = context.switchToHttp().getRequest<Request>();
        const key = providedKeyOf(request);
        if (
            key !== null &&
            checkInternalKey(key, readInternalApiKey()) === null
        ) {
            return true;
        }

        const token = bearerOf(request);
        if (!token) {
            // присланный ключ не подошёл — это отказ, а не «нечем войти»
            if (key !== null) {
                throw new ForbiddenException(APP_CACHE_SERVICE_ONLY_MESSAGE);
            }
            throw new UnauthorizedException(APP_CACHE_NO_CREDENTIALS_MESSAGE);
        }

        const subject = this.verify(token);
        if (subject.role === Role.SUPER_USER) {
            if (this.superUserTokens) return true;
            throw new ForbiddenException(APP_CACHE_SERVICE_ONLY_MESSAGE);
        }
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
        const message = APP_CACHE_FRAME_REJECTIONS[rejection];
        throw rejection === 'dataTooLarge'
            ? new PayloadTooLargeException(message)
            : new ForbiddenException(message);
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
