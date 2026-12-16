import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { AuthUser, CurrentUser, Role, Roles } from '@lib/auth';
import { CabinetAccessService } from '../../access/cabinet-access.service';
import { ConnectionFlowDto } from '../../dto/cabinet-connection-flow.dto';
import { CabinetConnectionFlowService } from './cabinet-connection-flow.service';

/**
 * Мастер «Подключение портала к April» в админке: сводка по шагам. Только
 * чтение; живые проверки (вебхук, ключи, готовность к OAuth) остаются
 * кнопками на своих страницах.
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
            'Сводка мастера подключения: вебхук, ключи локального приложения, установка, организация и владелец, виджеты, поля и смарт-процессы, режим авторизации бэкенда. У каждого шага — состояние, строка для человека и подсказка «что сделать». В Битрикс24 не обращается.',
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
}
