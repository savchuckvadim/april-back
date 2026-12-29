import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBearerAuth,
    ApiBody,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, Role, Roles } from '@lib/auth';
import { MARKETPLACE_WIDGET_CODES } from '@lib/marketplace-core';
import { UpdateWidgetDto } from './dto/update-widget.dto';
import { AdminWidgetDto, WidgetCatalogAdminDto } from './dto/widgets.dto';
import { WidgetSaveService } from './services/widget-save.service';
import { WidgetsViewService } from './services/widgets-view.service';

/**
 * Страница админки «Подключение» → «Виджеты приложения»: название, адрес
 * фронта и места встройки каждого виджета — одни на все порталы.
 */
@ApiTags('Admin: виджеты приложения')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/widgets')
export class WidgetsController {
    constructor(
        private readonly views: WidgetsViewService,
        private readonly saver: WidgetSaveService,
    ) {}

    @Get()
    @ApiOperation({
        summary: 'Виджеты приложения и справочник мест',
        description:
            'Все виджеты April с действующими названием, адресом фронта и местами встройки: откуда значение, что будет по умолчанию, кто менял. Вместе с ними — справочник мест Битрикс24 по разделам. В Битрикс24 не обращается.',
    })
    @ApiOkResponse({
        type: WidgetCatalogAdminDto,
        description: 'Виджеты и справочник мест встройки.',
    })
    async catalog(): Promise<WidgetCatalogAdminDto> {
        return new WidgetCatalogAdminDto(await this.views.catalog());
    }

    @Put(':code')
    @ApiOperation({
        summary: 'Сохранить виджет',
        description:
            'Меняет только присланные поля. null — вернуть значение по умолчанию; значение, равное умолчанию, в админке не хранится. Сначала проверяются все поля: ошибка в одном — не сохранено ничего. Привязки на порталах не трогает: новый адрес и новые места ставит «Обновить виджеты», новое название — «Переустановить виджеты».',
    })
    @ApiParam({
        name: 'code',
        description: 'Код виджета.',
        enum: MARKETPLACE_WIDGET_CODES,
        example: 'event-sales',
    })
    @ApiBody({
        type: UpdateWidgetDto,
        description: 'Поля, которые нужно изменить.',
    })
    @ApiOkResponse({
        type: AdminWidgetDto,
        description: 'Виджет после сохранения.',
    })
    @ApiBadRequestResponse({
        description:
            'Значение не подошло; в тексте — какое поле и почему. Не сохранено ничего.',
    })
    @ApiNotFoundResponse({ description: 'Виджета с таким кодом нет.' })
    async update(
        @Param('code') code: string,
        @Body() dto: UpdateWidgetDto,
        @CurrentUser('login') login?: string,
    ): Promise<AdminWidgetDto> {
        return new AdminWidgetDto(
            await this.saver.save(code, dto, login ?? null),
        );
    }
}
