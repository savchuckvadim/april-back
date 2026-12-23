import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiForbiddenResponse,
    ApiPayloadTooLargeResponse,
    ApiSecurity,
    ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { APRIL_INTERNAL_KEY_SECURITY } from '@lib/core/internal-key';
import {
    APP_CACHE_FORBIDDEN_DESCRIPTION,
    APP_CACHE_FRAME_ACCESS_KEY,
    APP_CACHE_FRAME_REJECTIONS,
    APP_CACHE_UNAUTHORIZED_DESCRIPTION,
} from './app-cache-access.const';
import { AppCacheAccessGuard } from './app-cache-access.guard';

/**
 * На весь контроллер: guard доступа и описания 401/403 в Swagger. Новая
 * ручка контроллера закрыта сразу — служебным доступом, пока её не пометят
 * {@link AppCacheFrameAccess}.
 */
export function AppCacheProtected(): ClassDecorator {
    return applyDecorators(
        UseGuards(AppCacheAccessGuard),
        ApiBearerAuth(),
        ApiSecurity(APRIL_INTERNAL_KEY_SECURITY),
        ApiUnauthorizedResponse({
            description: APP_CACHE_UNAUTHORIZED_DESCRIPTION,
        }),
        ApiForbiddenResponse({ description: APP_CACHE_FORBIDDEN_DESCRIPTION }),
    );
}

/**
 * Ручку зовёт фрейм сессией портала: личные настройки пользователя сессии
 * (правило — app-cache-frame-policy). Служебный доступ проходит и сюда.
 */
export function AppCacheFrameAccess(): MethodDecorator {
    return applyDecorators(
        SetMetadata(APP_CACHE_FRAME_ACCESS_KEY, true),
        ApiPayloadTooLargeResponse({
            description: APP_CACHE_FRAME_REJECTIONS.dataTooLarge,
        }),
    );
}
