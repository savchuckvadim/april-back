import {
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    Post,
    Put,
} from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBearerAuth,
    ApiBody,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, Role, Roles } from '@lib/auth';
import {
    MailSettingsStatusDto,
    MailSettingsTestDto,
    MailSettingsTestResultDto,
    MailSettingsUpdateDto,
} from './dto/mail-settings.dto';
import { MailSettingsSaveService } from './services/mail-settings-save.service';
import { MailSettingsStatusService } from './services/mail-settings-status.service';
import { MailSettingsTestService } from './services/mail-settings-test.service';

@ApiTags('Admin Mail Settings')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/mail-settings')
export class MailSettingsController {
    constructor(
        private readonly statuses: MailSettingsStatusService,
        private readonly saving: MailSettingsSaveService,
        private readonly testing: MailSettingsTestService,
    ) {}

    @Get()
    @ApiOperation({
        summary: 'Настройка почты',
        description:
            'Что действует для исходящей почты (админка или окружение) и что в этом не так. Пароль не отдаётся.',
    })
    @ApiOkResponse({
        type: MailSettingsStatusDto,
        description: 'Настройка почты без пароля.',
    })
    status(): Promise<MailSettingsStatusDto> {
        return this.statuses.status();
    }

    @Put()
    @ApiOperation({
        summary: 'Сохранить почту',
        description:
            'Все поля почты сохраняются разом и действуют в течение минуты. Пустой пароль оставляет сохранённый, если сервер и ящик не менялись.',
    })
    @ApiBody({
        type: MailSettingsUpdateDto,
        description: 'Настройка почты целиком.',
    })
    @ApiOkResponse({
        type: MailSettingsStatusDto,
        description: 'Настройка после сохранения.',
    })
    @ApiBadRequestResponse({
        description: 'Поле не прошло проверку или нужен пароль.',
    })
    save(
        @Body() dto: MailSettingsUpdateDto,
        @CurrentUser('login') login?: string,
    ): Promise<MailSettingsStatusDto> {
        return this.saving.save(dto, login ?? null);
    }

    @Delete()
    @ApiOperation({
        summary: 'Вернуть настройки сервера',
        description:
            'Убирает почту из админки: снова действуют переменные окружения.',
    })
    @ApiOkResponse({
        type: MailSettingsStatusDto,
        description: 'Настройка после сброса.',
    })
    reset(
        @CurrentUser('login') login?: string,
    ): Promise<MailSettingsStatusDto> {
        return this.saving.reset(login ?? null);
    }

    @Post('test')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Тестовое письмо',
        description:
            'Отправить письмо по действующим настройкам. Отказ — с причиной; если соединиться не удалось — с пробой DNS и портов 465/587.',
    })
    @ApiBody({ type: MailSettingsTestDto, description: 'Куда отправить.' })
    @ApiOkResponse({
        type: MailSettingsTestResultDto,
        description: 'Итог отправки.',
    })
    test(@Body() dto: MailSettingsTestDto): Promise<MailSettingsTestResultDto> {
        return this.testing.test(dto.email);
    }
}
