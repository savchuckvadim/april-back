import { Body, Controller, HttpCode, Optional, Post } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
    ApiBody,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { BxDepartmentStructureService } from '../services/bx-department-structure.service';
import {
    BX_DEPARTMENT_STRUCTURE_REQUESTED_EVENT,
    type BxDepartmentStructureRequestedEvent,
} from '../lib/structure-requested.event';
import {
    BxDepartmentStructureRequestDto,
    BxDepartmentStructureResponseDto,
} from '../dto/bx-department-structure.dto';

@ApiTags('Bitrix Domain Department')
@Controller('bx/department/structure')
export class BxDepartmentStructureController {
    constructor(
        private readonly service: BxDepartmentStructureService,
        /** Нет в приложениях без EventEmitterModule — тогда событие не шлём. */
        @Optional() private readonly events?: EventEmitter2,
    ) {}

    @ApiOperation({
        summary:
            'Структура отделов продаж (старый API) с мультирежимом, ролью пользователя и коллегами',
        description:
            'Мультирежим включается флагом is_multiple отдела в нашей БД (не приходит извне). Когда он включён — ищет по всей структуре портала все отделы группы (названия «ОП …» или «Отдел продаж»), возвращает их в прежнем формате (смерджены в одну структуру) и рядом — разбивку по каждому ОП с группами. Также определяет, руководитель ли текущий пользователь (cup/op/group) и возвращает его коллег по группе и по отделу. Суперпользователь вендора (сотрудник April, заведён в админке в карточке портала) получает currentUser.isSuperUser = true, visibility = all, headOf = cup, headOfDepartmentIds — все ОП и headOfSource = superuser; у остальных isSuperUser = false. Флаг applyEmployeeDefault (шлёт только KPI-отчёт) расширяет периметр рядового сотрудника отдела продаж до портальной настройки kpi-sales visibility_employee_default: visibility/subordinateIds по настройке, headOf остаётся null, headOfSource = portal_default. Без флага настройка не читается.',
    })
    @ApiBody({
        type: BxDepartmentStructureRequestDto,
        description:
            'Домен, группа отделов, id пользователя и флаг сброса кэша resetCache.',
    })
    @ApiOkResponse({
        description:
            'Смердженная структура, разбивка по отделам продаж и данные текущего пользователя',
        type: BxDepartmentStructureResponseDto,
    })
    @ApiNotFoundResponse({
        description: 'Отделы группы не найдены на портале',
    })
    @Post('')
    @HttpCode(200)
    async getStructure(
        @Body() dto: BxDepartmentStructureRequestDto,
    ): Promise<BxDepartmentStructureResponseDto> {
        const event: BxDepartmentStructureRequestedEvent = {
            domain: dto.domain,
        };
        this.events?.emit(BX_DEPARTMENT_STRUCTURE_REQUESTED_EVENT, event);
        return await this.service.getStructure(
            dto.domain,
            dto.department,
            dto.userId,
            dto.resetCache,
            { applyEmployeeDefault: dto.applyEmployeeDefault === true },
        );
    }
}
