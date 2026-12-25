import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBody,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
    ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { CabinetOkDto } from '../dto/cabinet-auth.dto';
import {
    CabinetConfirmEmailDto,
    CabinetEmailConfirmStateDto,
} from '../dto/cabinet-email-confirm.dto';
import { CabinetEmailConfirmService } from '../session/cabinet-email-confirm.service';

/**
 * Подтверждение почты по ссылке из письма — страница сайта, вход не нужен.
 * Рядом с ручками входа (CabinetAuthController), отдельным классом.
 */
@ApiTags('Кабинет клиента: вход')
@Controller('cabinet/auth/confirm-email')
export class CabinetEmailConfirmController {
    constructor(private readonly confirmations: CabinetEmailConfirmService) {}

    @Get(':token')
    @ApiOperation({
        summary: 'Проверить ссылку подтверждения почты',
        description:
            'Для страницы «Подтвердите почту»: действует ли ссылка и маска email. Ничего не подтверждает и не гасит — почтовые программы открывают ссылки сами.',
    })
    @ApiParam({
        name: 'token',
        description: 'Токен из ссылки.',
        type: String,
        example: '3f9a…c1',
    })
    @ApiOkResponse({
        type: CabinetEmailConfirmStateDto,
        description: 'Состояние ссылки.',
    })
    @ApiTooManyRequestsResponse({ description: 'Слишком много запросов.' })
    async inspect(
        @Param('token') token: string,
    ): Promise<CabinetEmailConfirmStateDto> {
        return this.confirmations.inspect(token);
    }

    @Post()
    @HttpCode(200)
    @ApiOperation({
        summary: 'Подтвердить почту',
        description:
            'Отмечает почту подтверждённой и гасит ссылку: второй раз она не сработает. Пароль не меняется, вход не выполняется.',
    })
    @ApiBody({ type: CabinetConfirmEmailDto, description: 'Токен из ссылки.' })
    @ApiOkResponse({ type: CabinetOkDto, description: 'Почта подтверждена.' })
    @ApiBadRequestResponse({
        description:
            'Ссылка недействительна, истекла, уже использована или почту с тех пор сменили.',
    })
    @ApiTooManyRequestsResponse({ description: 'Слишком много запросов.' })
    async confirm(@Body() dto: CabinetConfirmEmailDto): Promise<CabinetOkDto> {
        await this.confirmations.confirm(dto.token);
        return { ok: true };
    }
}
