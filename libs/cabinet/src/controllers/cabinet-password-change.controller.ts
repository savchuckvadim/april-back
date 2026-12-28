import { Body, Controller, HttpCode, Post, Res } from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBody,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
    ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Response } from 'express';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { CabinetAccess, CabinetCtx } from '../access/cabinet-access.decorator';
import { CabinetConfig } from '../config/cabinet.config';
import { CabinetContext } from '../domain/cabinet-context';
import {
    CabinetChangePasswordDto,
    CabinetPasswordSavedDto,
} from '../dto/cabinet-password.dto';
import { CabinetPasswordChangeService } from '../session/cabinet-password-change.service';
import { CabinetSessionService } from '../session/cabinet-session.service';
import { keepSignedIn } from '../session/refresh-cookie';

/**
 * Смена пароля вошедшим на сайт. Рядом с ручками входа: refresh-cookie
 * живёт только на их пути. Из фрейма Битрикса пароля нет — и менять нечего.
 */
@ApiTags('Кабинет клиента: вход')
@Controller('cabinet/auth/change-password')
export class CabinetPasswordChangeController {
    constructor(
        private readonly passwords: CabinetPasswordChangeService,
        private readonly sessions: CabinetSessionService,
        private readonly config: CabinetConfig,
    ) {}

    @Post()
    @HttpCode(200)
    @CabinetAccess('member')
    @ApiOperation({
        summary: 'Сменить пароль',
        description:
            'Только для входа с сайта. Нужен текущий пароль. Остальные входы с сайта завершаются, как только истечёт их короткий токен (до 15 минут), ссылки на пароль из старых писем гаснут; для этого браузера сессия открывается заново. 5 неверных попыток за 15 минут — пауза.',
    })
    @ApiBody({
        type: CabinetChangePasswordDto,
        description: 'Текущий и новый пароль.',
    })
    @ApiOkResponse({
        type: CabinetPasswordSavedDto,
        description: 'Пароль сменён.',
    })
    @ApiBadRequestResponse({
        description:
            'Текущий пароль неверный, новый не подходит или вход не с сайта.',
    })
    @ApiTooManyRequestsResponse({ description: 'Слишком много попыток.' })
    async change(
        @CabinetCtx() ctx: CabinetContext,
        @Body() dto: CabinetChangePasswordDto,
        @Res({ passthrough: true }) res: Response,
    ): Promise<CabinetPasswordSavedDto> {
        if (ctx.subject.kind !== 'account') {
            throw new UserInputException(
                'Пароль меняют после входа на сайте кабинета',
            );
        }
        const user = await this.passwords.change(
            ctx.subject.userId,
            dto.currentPassword,
            dto.newPassword,
        );
        const session = await this.sessions.open(user);
        return {
            ok: true,
            signedIn: keepSignedIn(res, this.config, session),
        };
    }
}
