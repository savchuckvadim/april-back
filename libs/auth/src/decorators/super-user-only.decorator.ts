import { applyDecorators, UseGuards } from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiForbiddenResponse,
    ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { RolesGuard } from '../guards/roles.guard';
import { Role } from '../types/role.enum';
import { Roles } from './roles.decorator';

/**
 * Ручки только для админки вендора: Bearer суперпользователя, иначе 401
 * или 403. Ставится на контроллер (новая ручка в нём закрыта сразу) или на
 * отдельный метод.
 *
 * Нужен приложениям без глобальных гардов (`AuthModule.forIssuer()`); там,
 * где стоит `AuthModule.forRoot()`, хватает `@Roles(Role.SUPER_USER)`.
 * Выключатель общий — `AUTH_ENABLED=false` пропускает запросы без токена.
 */
export function SuperUserOnly(): ClassDecorator & MethodDecorator {
    return applyDecorators(
        UseGuards(JwtAuthGuard, RolesGuard),
        Roles(Role.SUPER_USER),
        ApiBearerAuth(),
        ApiUnauthorizedResponse({
            description: 'Нет или просрочен токен входа в админку (Bearer)',
        }),
        ApiForbiddenResponse({
            description: 'Токен не суперпользователя: ручка только для админки',
        }),
    );
}
