import {
    Body,
    Controller,
    Get,
    Param,
    ParseIntPipe,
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
import {
    ConnectionEntitiesMarkDto,
    ConnectionFlowDto,
} from '../../dto/cabinet-connection-flow.dto';
import { CabinetConnectionFlowService } from './cabinet-connection-flow.service';

/**
 * Мастер «Подключение портала к April» в админке: сводка по шагам и ручная
 * отметка «поля и смарт-процессы установлены». Живые проверки (вебхук,
 * ключи, готовность к OAuth) — у своих ручек.
 */
@ApiTags('Admin: кабинет клиента')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/cabinet/portals/:portalId/connection-flow')
export class CabinetConnectionFlowAdminController {
    constructor(
        private readonly access: CabinetAccessService,
        private readonly connectionFlow: CabinetConnectionFlowService,
    ) {}

    @Get()
    @ApiOperation({
        summary: 'Подключение портала к April: шаги',
        description:
            'Сводка мастера подключения: клиент, владелец кабинета, вебхук, ключи локального приложения, установка, сотрудники, виджеты, поля и смарт-процессы, режим авторизации бэкенда. У каждого шага — состояние, строка для человека и подсказка «что сделать». Рядом — чей портал, откуда он появился и допущен ли к сервису. В Битрикс24 не обращается.',
    })
    @ApiParam({ name: 'portalId', description: 'ID портала.', example: 12 })
    @ApiOkResponse({
        type: ConnectionFlowDto,
        description: 'Шаги подключения по порядку.',
    })
    async flow(
        @CurrentUser() user: AuthUser,
        @Param('portalId', ParseIntPipe) portalId: number,
    ): Promise<ConnectionFlowDto> {
        return this.connectionFlow.flow(
            await this.access.resolve(user, BigInt(portalId)),
        );
    }

    @Put('entities-mark')
    @ApiOperation({
        summary: 'Отметить: поля и смарт-процессы установлены',
        description:
            'Ручная отметка для портала, заведённого в админке: там поля, смарт-процессы и справочники ставятся мимо установки приложения, и проверить их автоматически нельзя. Ничего не устанавливает. Состояние портала, пришедшего через установку приложения, отметка не меняет.',
    })
    @ApiParam({ name: 'portalId', description: 'ID портала.', example: 12 })
    @ApiBody({
        type: ConnectionEntitiesMarkDto,
        description: 'Поставить или снять отметку.',
    })
    @ApiOkResponse({
        type: ConnectionFlowDto,
        description: 'Шаги подключения с учётом отметки.',
    })
    @ApiBadRequestResponse({
        description: 'У портала не указан домен Битрикс24.',
    })
    async markEntities(
        @CurrentUser() user: AuthUser,
        @Param('portalId', ParseIntPipe) portalId: number,
        @Body() dto: ConnectionEntitiesMarkDto,
    ): Promise<ConnectionFlowDto> {
        return this.connectionFlow.markEntities(
            await this.access.resolve(user, BigInt(portalId)),
            dto.done,
        );
    }
}
