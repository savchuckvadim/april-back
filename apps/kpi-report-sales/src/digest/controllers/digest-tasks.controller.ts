import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBody,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { PortalSessionProtected } from '@lib/auth';
import {
    KpiDigestTasksListRequestDto,
    KpiDigestTasksListResponseDto,
} from '../dto/digest-tasks-list.dto';
import { digestDateOr400 } from '../lib/digest-date-request.util';
import { DigestTasksListService } from '../services/digest-tasks-list.service';

/**
 * Задачи Битрикса за числом дневного дайджеста (колонки рядом с «План
 * CRM»): список задач, которые стоят за «С утра», «Хоть раз за день»,
 * «Сейчас на день», «Закрыто за день» и их разбивками. Под сессией портала
 * (режим — PORTAL_SESSION_GUARD_MODE), только чтение.
 */
@ApiTags('Sales Report')
@Controller('kpi-report/digest')
export class KpiDigestTasksController {
    constructor(private readonly list: DigestTasksListService) {}

    @PortalSessionProtected()
    @Post('tasks')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Задачи за числом дневного дайджеста',
        description:
            'Список задач группы обзвона сотрудника за день по колонке ' +
            'дайджеста (morning — «С утра», ever — «Хоть раз за день», now — ' +
            '«Сейчас на день», closed — «Закрыто за день») и, если задана, ' +
            'разбивке (например ever:addedCreated, closed:overdue), ' +
            'постранично: название, ссылка на задачу, создана, срок сейчас и ' +
            'в начале рабочего дня, когда закрыта, колонки и разбивки, ' +
            'привязки к CRM. Строки берутся из тех же задач дня, из которых ' +
            'посчитано число (кэш дайджеста: закрытый день — 30 дней, ' +
            'сегодня — 5 минут); нет в кэше — задачи дня сотрудника ' +
            'считаются заново в этом запросе.',
    })
    @ApiBody({
        type: KpiDigestTasksListRequestDto,
        description: 'Портал, день, сотрудник, колонка, разбивка и страница.',
    })
    @ApiOkResponse({
        type: KpiDigestTasksListResponseDto,
        description: 'Страница задач, всего за числом и когда посчитано.',
    })
    @ApiBadRequestResponse({
        description:
            'Неверная дата, разбивка не от этой колонки, задачи в дайджесте ' +
            'выключены на портале или группа задач обзвона не задана.',
    })
    async tasks(
        @Body() dto: KpiDigestTasksListRequestDto,
    ): Promise<KpiDigestTasksListResponseDto> {
        return this.list.list({
            domain: dto.domain,
            date: digestDateOr400(dto.date),
            userId: dto.userId,
            metric: dto.metric,
            part: dto.part,
            page: dto.page,
            pageSize: dto.pageSize,
        });
    }
}
