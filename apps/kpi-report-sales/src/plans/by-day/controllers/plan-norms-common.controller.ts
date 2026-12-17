import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBody,
    ApiConflictResponse,
    ApiForbiddenResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { PortalSessionProtected } from '@lib/auth';
import {
    assertPlanPerimeter,
    assertPlanPerimeterTargets,
} from '../../domain/plan-perimeter.util';
import {
    PLAN_EDIT_FORBIDDEN_MESSAGE,
    PlanEditAccessService,
} from '../../services/plan-edit-access.service';
import { PLAN_COMMON_NORM_FORBIDDEN_MESSAGE } from '../constants/plan-days.const';
import {
    PLAN_COMMON_NORM_DELETE_NOT_FUTURE_MESSAGE,
    PLAN_COMMON_NORM_STALE_MESSAGE,
} from '../constants/plan-norm-common.const';
import { PLAN_VALIDATION_MESSAGES } from '../constants/plan-validation-messages.const';
import {
    PlanNormApplyCommonPreviewResponseDto,
    PlanNormApplyCommonResponseDto,
} from '../dto/plan-norm-common-response.dto';
import {
    PlanNormApplyCommonPreviewRequestDto,
    PlanNormApplyCommonRequestDto,
} from '../dto/plan-norm-common.dto';
import { PlanDaysEditService } from '../services/plan-days-edit.service';
import { PlanNormCommonService } from '../services/plan-norm-common.service';

/**
 * Одна норма для всех с исключениями — переход с личных норм (например,
 * перенесённых из полей «30 в месяц, всегда») на общую: предпросмотр «кого
 * заменит» и применение одной транзакцией. Право — как у нормы «для всех»
 * в norms/add: периметр на всех сотрудников продаж (иначе 403);
 * исключения — только сотрудники периметра. Сессия портала проверяется
 * всегда; «Смотреть как…» закрыт. Выключенная настройка — 409 до проверки
 * права.
 */
@ApiTags('Sales Plans')
@Controller('kpi-report/plans/norms')
export class PlanNormsCommonController {
    constructor(
        private readonly common: PlanNormCommonService,
        private readonly edits: PlanDaysEditService,
        private readonly access: PlanEditAccessService,
    ) {}

    @PortalSessionProtected({ viewAs: false, enforce: true })
    @Post('apply-common/preview')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Кого заменит одна норма для всех',
        description:
            'Без записи: чьи личные нормы показателя заменит норма «для ' +
            'всех» с даты validFrom — у кого в эту дату действовала бы своя ' +
            'личная норма, начавшаяся раньше (при одной дате важнее личная — ' +
            'такие не заменяются); у кого своя личная норма продолжит ' +
            'действовать (с той же или более поздней датой, включая ' +
            'будущие); у кого на эту дату нормы нет — общая даст им план. ' +
            'Поимённо — сотрудники отделов продаж в периметре, с версией ' +
            'нормы; заменяемые остальных — числом. 400 — дата не позже ' +
            '2000-01-01 («всегда»). 409 — планы по дням выключены (до ' +
            'проверки права). 403 — нет права или периметр не на всех ' +
            'сотрудников продаж.',
    })
    @ApiBody({ type: PlanNormApplyCommonPreviewRequestDto })
    @ApiOkResponse({ type: PlanNormApplyCommonPreviewResponseDto })
    @ApiBadRequestResponse({
        description: `«${PLAN_VALIDATION_MESSAGES.commonNormValidFromBeginning}».`,
    })
    @ApiForbiddenResponse({
        description: `${PLAN_EDIT_FORBIDDEN_MESSAGE} / ${PLAN_COMMON_NORM_FORBIDDEN_MESSAGE}`,
    })
    async preview(
        @Body() dto: PlanNormApplyCommonPreviewRequestDto,
    ): Promise<PlanNormApplyCommonPreviewResponseDto> {
        await this.edits.assertEnabled(dto.domain);
        const perimeter = await this.access.assertCanEdit(
            dto.domain,
            dto.requesterUserId,
        );
        assertPlanPerimeter(perimeter, null);
        return this.common.preview(
            dto.domain,
            perimeter,
            dto.code,
            dto.validFrom,
        );
    }

    @PortalSessionProtected({ viewAs: false, enforce: true })
    @Post('apply-common')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Одна норма для всех с исключениями',
        description:
            'Одной транзакцией: версия нормы «для всех» с даты validFrom и ' +
            'для каждого из keepUserIds — личная версия с той же датой и ' +
            'тем же значением и сроком, что действовали у него в эту дату ' +
            '(при одной дате важнее личная — исключение сохраняется). ' +
            'Остальные личные нормы, начавшиеся раньше, с этой даты ' +
            'перекрывает общая; прежние версии остаются в истории. Прошлая ' +
            'дата — правка задним числом: планы прошлых дней пересчитаются. ' +
            'Будущие личные из deleteFutureIds удаляются в той же ' +
            'транзакции. Перед записью предпросмотр пересчитывается по ' +
            'нормам этой транзакции (строки показателя заблокированы): ' +
            'заменяемые или остающиеся не совпали с expectedReplacedIds / ' +
            'expectedStaysIds — 409 «нормы изменились», ничего не записано. ' +
            'Журнал, сброс кэша и зеркало в поля — один раз. 409 — ещё: ' +
            'планы по дням выключены (до проверки права), у кого-то из ' +
            'keepUserIds заменять нечего, удалить просят не будущую или не ' +
            'остающуюся. 403 — нет права, периметр не на всех сотрудников ' +
            'продаж, исключение или удаляемая норма вне периметра. Во всех ' +
            'отказах ничего не записано.',
    })
    @ApiBody({ type: PlanNormApplyCommonRequestDto })
    @ApiOkResponse({ type: PlanNormApplyCommonResponseDto })
    @ApiBadRequestResponse({
        description:
            'Тело не прошло проверку — текст по-русски, например: ' +
            `«${PLAN_VALIDATION_MESSAGES.normKeepUserIdsList}», ` +
            `«${PLAN_VALIDATION_MESSAGES.normValueMin}», ` +
            `«${PLAN_VALIDATION_MESSAGES.commonNormValidFromBeginning}».`,
    })
    @ApiForbiddenResponse({
        description: `${PLAN_EDIT_FORBIDDEN_MESSAGE} / ${PLAN_COMMON_NORM_FORBIDDEN_MESSAGE}`,
    })
    @ApiConflictResponse({
        description:
            `${PLAN_COMMON_NORM_STALE_MESSAGE} / ` +
            `${PLAN_COMMON_NORM_DELETE_NOT_FUTURE_MESSAGE} / Планы по дням ` +
            'выключены / у сотрудника из исключений нет своей личной нормы, ' +
            'которую заменила бы общая.',
    })
    async apply(
        @Body() dto: PlanNormApplyCommonRequestDto,
    ): Promise<PlanNormApplyCommonResponseDto> {
        const keepUserIds = [...new Set(dto.keepUserIds ?? [])];
        await this.edits.assertEnabled(dto.domain);
        const perimeter = await this.access.assertCanEdit(
            dto.domain,
            dto.requesterUserId,
        );
        assertPlanPerimeterTargets(perimeter, [null, ...keepUserIds]);
        return this.common.apply(dto.domain, perimeter, {
            code: dto.code,
            unit: dto.periodUnit,
            value: dto.value,
            validFrom: dto.validFrom,
            keepUserIds,
            expectedReplacedIds: dto.expectedReplacedIds,
            expectedStaysIds: dto.expectedStaysIds,
            deleteFutureIds: [...new Set(dto.deleteFutureIds ?? [])],
            editorUserId: Number(dto.requesterUserId),
        });
    }
}
