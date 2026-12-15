import {
    Body,
    Controller,
    Get,
    HttpCode,
    Param,
    ParseIntPipe,
    Post,
    Put,
} from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBearerAuth,
    ApiBody,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { AuthUser, CurrentUser, Role, Roles } from '@lib/auth';
import { CabinetAccessService } from '../../access/cabinet-access.service';
import { portalRefOf } from '../../controllers/cabinet-portal-ref.util';
import {
    AuthModeCheckDto,
    AuthModeNotReadyDto,
    AuthModeStateDto,
    SwitchAuthModeDto,
} from '../../dto/cabinet-auth-mode.dto';
import {
    AuthModePortal,
    CabinetAuthModeService,
} from './cabinet-auth-mode.service';

const PORTAL_PARAM = {
    name: 'portalId',
    description: 'ID портала.',
    example: 12,
};

/**
 * Перевод портала с вебхука на токен приложения April (OAuth) и обратно.
 * Только April из админки (решение владельца 14.12.2026).
 */
@ApiTags('Admin: кабинет клиента')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/cabinet/portals/:portalId/auth-mode')
export class CabinetAuthModeAdminController {
    constructor(
        private readonly access: CabinetAccessService,
        private readonly authMode: CabinetAuthModeService,
    ) {}

    @Get()
    @ApiOperation({
        summary: 'Режим авторизации бэкенда',
        description:
            'Чем бэкенд ходит в Битрикс24 портала: вебхук, токен приложения или авто.',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiOkResponse({ type: AuthModeStateDto, description: 'Текущий режим.' })
    async state(
        @CurrentUser() user: AuthUser,
        @Param('portalId', ParseIntPipe) portalId: number,
    ): Promise<AuthModeStateDto> {
        return this.authMode.state(await this.portal(user, portalId));
    }

    @Post('check')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Проверить готовность к OAuth',
        description:
            'Установка, обновление токена, права приложения, модель портала и вебхук — пробными вызовами токеном приложения. Режим не меняет.',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiOkResponse({ type: AuthModeCheckDto, description: 'Итог проверки.' })
    async check(
        @CurrentUser() user: AuthUser,
        @Param('portalId', ParseIntPipe) portalId: number,
    ): Promise<AuthModeCheckDto> {
        return this.authMode.check(await this.portal(user, portalId));
    }

    @Put()
    @ApiOperation({
        summary: 'Перевести на OAuth или вернуть вебхук',
        description:
            'app — только после успешной проверки (она повторяется здесь же); webhook — сразу, это откат. Действует на все фоновые задачи и хуки портала в течение минуты.',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiBody({ type: SwitchAuthModeDto, description: 'Новый режим.' })
    @ApiOkResponse({
        type: AuthModeStateDto,
        description: 'Режим после переключения.',
    })
    @ApiBadRequestResponse({
        type: AuthModeNotReadyDto,
        description: 'Портал не готов к OAuth — в ответе шаги проверки.',
    })
    async switch(
        @CurrentUser() user: AuthUser,
        @Param('portalId', ParseIntPipe) portalId: number,
        @Body() dto: SwitchAuthModeDto,
    ): Promise<AuthModeStateDto> {
        return this.authMode.switch(
            await this.portal(user, portalId),
            dto.mode,
        );
    }

    private async portal(
        user: AuthUser,
        portalId: number,
    ): Promise<AuthModePortal> {
        const ctx = await this.access.resolve(user, BigInt(portalId));
        return { ...portalRefOf(ctx), portalId };
    }
}
