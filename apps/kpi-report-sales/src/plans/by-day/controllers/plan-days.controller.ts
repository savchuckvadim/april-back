import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
    ApiBody,
    ApiForbiddenResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { PortalSessionProtected } from '@lib/auth';
import {
    PLAN_EDIT_FORBIDDEN_MESSAGE,
    PlanEditAccessService,
} from '../../services/plan-edit-access.service';
import { toDayMarkDto, toOverrideDto } from '../domain/plan-days.presenter';
import {
    PlanCalendarRequestDto,
    PlanCalendarResponseDto,
} from '../dto/plan-calendar.dto';
import {
    PlanDaySaveRequestDto,
    PlanDaySaveResponseDto,
    PlanOverrideDeleteRequestDto,
    PlanOverrideDeleteResponseDto,
    PlanOverrideSaveRequestDto,
    PlanOverrideSaveResponseDto,
} from '../dto/plan-day-marks.dto';
import {
    PlanPeriodRequestDto,
    PlanPeriodResponseDto,
} from '../dto/plan-period.dto';
import { PlanDaysEditService } from '../services/plan-days-edit.service';
import { PlanDaysQueryService } from '../services/plan-days-query.service';

/**
 * Дни сотрудников и правки планов на дату (настройка портала
 * `report_plans_by_day`): календарь месяца «сотрудник × дни», отметка дня
 * («не был», «полдня»), правка числа показателя на дату и план периода
 * для потребителей (дайджест — план на день, отчёт сотрудника). Под
 * сессией портала: читает тот, кто видит отчёт; правит — руководитель ОП
 * или ЦУП и суперпользователь (двойник фронтового права PLANS_CONFIGURE),
 * автор — пользователь сессии. Выключенная настройка: чтения —
 * enabled = false, правки — 409.
 */
@ApiTags('Sales Plans')
@Controller('kpi-report/plans')
export class PlanDaysController {
    constructor(
        private readonly queries: PlanDaysQueryService,
        private readonly edits: PlanDaysEditService,
        private readonly access: PlanEditAccessService,
    ) {}

    @PortalSessionProtected()
    @Post('days/calendar')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Календарь планов месяца',
        description:
            'Сотрудники × дни месяца: рабочий ли день по графику портала, ' +
            'отметки дня (доля, причина, комментарий, кто и когда поправил), ' +
            'правки чисел на даты и рассчитанный план каждого дня по ' +
            'показателям — той же формулой, что у отчёта.',
    })
    @ApiBody({ type: PlanCalendarRequestDto })
    @ApiOkResponse({ type: PlanCalendarResponseDto })
    async calendar(
        @Body() dto: PlanCalendarRequestDto,
    ): Promise<PlanCalendarResponseDto> {
        return this.queries.calendar(dto);
    }

    @PortalSessionProtected({ viewAs: false })
    @Post('days/save')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Сохранить день сотрудника',
        description:
            'Доля рабочего дня (1 — был, 0.5 — полдня, 0 — не было), причина ' +
            'и комментарий. Прошлый день править можно — план дня, недели и ' +
            'месяца пересчитается; продажи, суммы и аванс долю не учитывают. ' +
            'День текущего месяца — месячный план пишется в поля ' +
            'пользователя (зеркало). 409 — планы по дням выключены.',
    })
    @ApiBody({ type: PlanDaySaveRequestDto })
    @ApiOkResponse({ type: PlanDaySaveResponseDto })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async saveDay(
        @Body() dto: PlanDaySaveRequestDto,
    ): Promise<PlanDaySaveResponseDto> {
        await this.access.assertCanEdit(dto.domain, dto.requesterUserId);
        const { record, mirrorQueued } = await this.edits.saveDay(dto.domain, {
            userId: dto.userId,
            day: dto.day,
            share: dto.share,
            reason: dto.reason ?? null,
            comment: dto.comment?.trim() || null,
            editorUserId: Number(dto.requesterUserId),
        });
        return { day: toDayMarkDto(record), mirrorQueued };
    }

    @PortalSessionProtected({ viewAs: false })
    @Post('overrides/save')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Сохранить правку плана на дату',
        description:
            'Число плана одного показателя у сотрудника на день — важнее ' +
            'нормы, графика и доли дня. Повторное сохранение переписывает ' +
            'правку. 409 — планы по дням выключены.',
    })
    @ApiBody({ type: PlanOverrideSaveRequestDto })
    @ApiOkResponse({ type: PlanOverrideSaveResponseDto })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async saveOverride(
        @Body() dto: PlanOverrideSaveRequestDto,
    ): Promise<PlanOverrideSaveResponseDto> {
        await this.access.assertCanEdit(dto.domain, dto.requesterUserId);
        const { record, mirrorQueued } = await this.edits.saveOverride(
            dto.domain,
            {
                userId: dto.userId,
                day: dto.day,
                code: dto.code,
                value: dto.value,
                comment: dto.comment?.trim() || null,
                editorUserId: Number(dto.requesterUserId),
            },
        );
        return { override: toOverrideDto(record), mirrorQueued };
    }

    @PortalSessionProtected({ viewAs: false })
    @Post('overrides/delete')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Снять правку плана на дату',
        description:
            'План дня снова считается по норме и доле дня. Правки не было — ' +
            'removed = false. 409 — планы по дням выключены.',
    })
    @ApiBody({ type: PlanOverrideDeleteRequestDto })
    @ApiOkResponse({ type: PlanOverrideDeleteResponseDto })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async deleteOverride(
        @Body() dto: PlanOverrideDeleteRequestDto,
    ): Promise<PlanOverrideDeleteResponseDto> {
        await this.access.assertCanEdit(dto.domain, dto.requesterUserId);
        const { record, mirrorQueued } = await this.edits.deleteOverride(
            dto.domain,
            {
                userId: dto.userId,
                day: dto.day,
                code: dto.code,
            },
        );
        return { removed: record, mirrorQueued };
    }

    @PortalSessionProtected()
    @Post('period')
    @HttpCode(200)
    @ApiOperation({
        summary: 'План за период для потребителей',
        description:
            'Сотрудник × показатель: план периода (сумма планов дней, без ' +
            'округления) и по флагу byDay — план каждого дня. Для дайджеста ' +
            '(план на день), отчёта сотрудника и других экранов, которые ' +
            'раньше считали план сами по полям пользователя. Выключенная ' +
            'настройка — enabled = false без планов.',
    })
    @ApiBody({ type: PlanPeriodRequestDto })
    @ApiOkResponse({ type: PlanPeriodResponseDto })
    async period(
        @Body() dto: PlanPeriodRequestDto,
    ): Promise<PlanPeriodResponseDto> {
        return this.queries.period(dto);
    }
}
