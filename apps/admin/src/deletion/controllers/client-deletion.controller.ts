import {
    Body,
    Controller,
    Delete,
    Get,
    Param,
    ParseIntPipe,
} from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBearerAuth,
    ApiBody,
    ApiConflictResponse,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, Role, Roles } from '@lib/auth';
import {
    DeleteClientDto,
    DeletionCheckDto,
    DeletionResultDto,
} from '../dto/deletion.dto';
import { ClientDeletionService } from '../services/client-deletion.service';

/** Удаление клиента: сначала проверка, потом удаление с подтверждением. */
@ApiTags('Admin Client Management')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/clients')
export class ClientDeletionController {
    constructor(private readonly deletion: ClientDeletionService) {}

    @Get(':id/deletion')
    @ApiOperation({
        summary: 'Можно ли удалить клиента',
        description:
            'Считает порталы, учётки людей и коды подключения организации. Мешают порталы и учётки с доступом к порталам; учётки без доступа исчезнут вместе с клиентом. Ничего не меняет.',
    })
    @ApiParam({ name: 'id', description: 'ID клиента.', example: 5 })
    @ApiOkResponse({
        type: DeletionCheckDto,
        description: 'Что мешает удалить и что исчезнет вместе с клиентом.',
    })
    @ApiNotFoundResponse({ description: 'Клиента с таким ID нет.' })
    check(@Param('id', ParseIntPipe) id: number): Promise<DeletionCheckDto> {
        return this.deletion.check(id);
    }

    @Delete(':id')
    @ApiOperation({
        summary: 'Удалить пустого клиента',
        description:
            'Удаляет организацию насовсем. Проверка повторяется: с порталами или учётками, у которых есть доступ к порталам, удаления не будет. Название вводят целиком.',
    })
    @ApiParam({ name: 'id', description: 'ID клиента.', example: 5 })
    @ApiBody({
        type: DeleteClientDto,
        description: 'Название удаляемой организации.',
    })
    @ApiOkResponse({
        type: DeletionResultDto,
        description: 'Клиент удалён; что исчезло вместе с ним.',
    })
    @ApiBadRequestResponse({ description: 'Название не совпало.' })
    @ApiNotFoundResponse({ description: 'Клиента с таким ID нет.' })
    @ApiConflictResponse({
        description:
            'У клиента есть порталы или учётки с доступом; что мешает — в тексте.',
    })
    remove(
        @Param('id', ParseIntPipe) id: number,
        @Body() dto: DeleteClientDto,
        @CurrentUser('login') login?: string,
    ): Promise<DeletionResultDto> {
        return this.deletion.delete(id, dto.name, login ?? null);
    }
}
