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
import { PLAN_MIRROR_JOB_KIND } from '../constants/plan-mirror.const';
import { PlanEditorRequestDto } from '../dto/plan-days-common.dto';
import { PlanMirrorRunResponseDto } from '../dto/plan-mirror-run.dto';
import { PlanDaysEditService } from '../services/plan-days-edit.service';
import { PlanMirrorQueue } from '../services/plan-mirror.queue';

/**
 * Зеркало планов по дням в поля пользователя по кнопке: обычно пишется
 * само (правка нормы, сохранение старым окном, смена периода в конфиге,
 * каждую ночь); ручка нужна, когда запись не удалась и ждать ночи не
 * хочется. Сессия портала проверяется всегда, право — PLANS_CONFIGURE.
 */
@ApiTags('Sales Plans')
@Controller('kpi-report/plans/mirror')
export class PlanMirrorController {
    constructor(
        private readonly edits: PlanDaysEditService,
        private readonly access: PlanEditAccessService,
        private readonly mirrors: PlanMirrorQueue,
    ) {}

    @PortalSessionProtected({ viewAs: false, enforce: true })
    @Post('run')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Записать зеркало планов в поля пользователя сейчас',
        description:
            'Ставит в очередь запись плана по нормам на текущий период ' +
            '(месяц, квартал или год из конфига) в поля ' +
            'UF_USR_A_SALES_PLAN_* сотрудников отделов продаж и всех с ' +
            'личными нормами — только отличия. Такая задача уже ждёт — новая ' +
            'не ставится. Действие на весь портал: периметр не проверяется — ' +
            'только право. 409 — планы по дням выключены (до проверки права).',
    })
    @ApiBody({ type: PlanEditorRequestDto })
    @ApiOkResponse({ type: PlanMirrorRunResponseDto })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async run(
        @Body() dto: PlanEditorRequestDto,
    ): Promise<PlanMirrorRunResponseDto> {
        await this.edits.assertEnabled(dto.domain);
        await this.access.assertCanEditWithoutPerimeter(
            dto.domain,
            dto.requesterUserId,
        );
        return {
            queued: await this.mirrors.enqueue(
                dto.domain,
                PLAN_MIRROR_JOB_KIND.manual,
            ),
        };
    }
}
