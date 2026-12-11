import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBody,
    ApiConflictResponse,
    ApiForbiddenResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, Role, Roles } from '@lib/auth';
import { DbTablesReadService } from '../services/db-tables-read.service';
import { DbCleanupService } from '../services/db-cleanup.service';
import {
    DbCleanupRequestDto,
    DbCleanupResultDto,
    DbTablesOverviewDto,
} from '../dto/db-tables.dto';

@ApiTags('Admin Maintenance')
@Roles(Role.SUPER_USER)
@Controller('admin/maintenance/db-tables')
export class DbTablesController {
    constructor(
        private readonly reader: DbTablesReadService,
        private readonly cleaner: DbCleanupService,
    ) {}

    @Get()
    @ApiOperation({
        summary: 'Database tables overview',
        description:
            'Таблицы общей базы с размером, примерным числом строк и датами, ' +
            'самые большие сверху. Отдельно — наборы «мёртвых» таблиц, которые ' +
            'разрешено очистить, с датой их самой свежей записи.',
    })
    @ApiOkResponse({
        type: DbTablesOverviewDto,
        description: 'Размеры таблиц и наборы, доступные для очистки.',
    })
    async overview(): Promise<DbTablesOverviewDto> {
        return this.reader.overview();
    }

    @Post('cleanup')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Clean up a whitelisted table set',
        description:
            'Очищает (TRUNCATE) набор таблиц из закрытого списка и освобождает ' +
            'место на диске. Нужно подтверждение — ключ набора, введённый вручную. ' +
            'Очистка запрещена, если в наборе есть записи моложе порога: значит, ' +
            'запись снова включили. Каждая очистка пишется в журнал с логином.',
    })
    @ApiBody({
        type: DbCleanupRequestDto,
        description: 'Какой набор очистить и подтверждение.',
    })
    @ApiOkResponse({
        type: DbCleanupResultDto,
        description: 'Какие таблицы очищены и сколько места они занимали.',
    })
    @ApiBadRequestResponse({
        description: 'Подтверждение не совпало с ключом набора.',
    })
    @ApiConflictResponse({
        description:
            'В наборе есть свежие записи или его таблиц нет в базе — очистка не выполнена.',
    })
    @ApiForbiddenResponse({
        description: 'У пользователя базы нет права очищать эти таблицы.',
    })
    async cleanup(
        @Body() dto: DbCleanupRequestDto,
        @CurrentUser('login') login?: string,
    ): Promise<DbCleanupResultDto> {
        return this.cleaner.cleanup(dto, login ?? null);
    }
}
