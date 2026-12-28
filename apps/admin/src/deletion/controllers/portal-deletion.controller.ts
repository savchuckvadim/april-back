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
    DeletePortalDto,
    DeletionCheckDto,
    DeletionResultDto,
} from '../dto/deletion.dto';
import { PortalDeletionService } from '../services/portal-deletion.service';

/** Удаление портала: сначала проверка, потом удаление с подтверждением. */
@ApiTags('Admin Portal Management')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/portals')
export class PortalDeletionController {
    constructor(private readonly deletion: PortalDeletionService) {}

    @Get(':id/deletion')
    @ApiOperation({
        summary: 'Можно ли удалить портал',
        description:
            'Считает, что привязано к порталу: ключи, приложение, люди, документы, данные отчётов. Мешает всё, кроме кэша, загруженных данных KPI и настроек портала; у строки-заготовки (слово вместо адреса) — ещё поставщика и ключей старого сайта. Ничего не меняет.',
    })
    @ApiParam({ name: 'id', description: 'ID портала.', example: 7 })
    @ApiOkResponse({
        type: DeletionCheckDto,
        description: 'Что мешает удалить и что исчезнет вместе с порталом.',
    })
    @ApiNotFoundResponse({ description: 'Портала с таким ID нет.' })
    check(@Param('id', ParseIntPipe) id: number): Promise<DeletionCheckDto> {
        return this.deletion.check(id);
    }

    @Delete(':id')
    @ApiOperation({
        summary: 'Удалить пустой портал',
        description:
            'Удаляет портал насовсем. Проверка повторяется: если к порталу что-то привязано, удаления не будет. Домен вводят целиком.',
    })
    @ApiParam({ name: 'id', description: 'ID портала.', example: 7 })
    @ApiBody({
        type: DeletePortalDto,
        description: 'Домен удаляемого портала.',
    })
    @ApiOkResponse({
        type: DeletionResultDto,
        description: 'Портал удалён; что исчезло вместе с ним.',
    })
    @ApiBadRequestResponse({ description: 'Домен не совпал.' })
    @ApiNotFoundResponse({ description: 'Портала с таким ID нет.' })
    @ApiConflictResponse({
        description: 'Портал не пустой; что мешает — в тексте.',
    })
    remove(
        @Param('id', ParseIntPipe) id: number,
        @Body() dto: DeletePortalDto,
        @CurrentUser('login') login?: string,
    ): Promise<DeletionResultDto> {
        return this.deletion.delete(id, dto.domain, login ?? null);
    }
}
