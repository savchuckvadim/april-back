import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
    ApiBadRequestResponse,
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
import { assertPlanPerimeterTargets } from '../../domain/plan-perimeter.util';
import { PLAN_VALIDATION_MESSAGES } from '../constants/plan-validation-messages.const';
import { toNormDto } from '../domain/plan-days.presenter';
import { planNormTargetsOf } from '../domain/plan-norm-targets.util';
import { PLAN_NORM_FUTURE_STATE } from '../domain/plan-norm-status.util';
import { PlanEditorRequestDto } from '../dto/plan-days-common.dto';
import { PlanLegacyImportResponseDto } from '../dto/plan-legacy-import.dto';
import {
    PlanNormAddRequestDto,
    PlanNormAddResponseDto,
} from '../dto/plan-norm-add.dto';
import {
    PlanNormDeleteRequestDto,
    PlanNormDeleteResponseDto,
    PlanNormsListResponseDto,
} from '../dto/plan-norms.dto';
import { PlanDaysEditService } from '../services/plan-days-edit.service';
import { PlanDaysQueryService } from '../services/plan-days-query.service';

/**
 * Нормы планов по дням (настройка портала `report_plans_by_day`): список
 * версий с историей, новая версия с даты, удаление будущей версии, первый
 * перенос полей пользователя по кнопке. Сессия портала проверяется всегда
 * (enforce: фронт kpi-sales шлёт ключ на каждый запрос); читать и править
 * — только с правом PLANS_CONFIGURE (суперпользователь или руководитель
 * ОП / ЦУП) и только в своём периметре: личные нормы — сотрудников своих
 * отделов (ЦУП и суперпользователь — всего портала), «для всех» — видны
 * всем с правом, менять — только при периметре на всех сотрудников продаж
 * (иначе 403). Автор — пользователь сессии. Выключенная настройка: список
 * пуст (enabled = false) без проверки права, правки — 409 до проверки
 * права.
 */
@ApiTags('Sales Plans')
@Controller('kpi-report/plans/norms')
export class PlanNormsController {
    constructor(
        private readonly queries: PlanDaysQueryService,
        private readonly edits: PlanDaysEditService,
        private readonly access: PlanEditAccessService,
    ) {}

    @PortalSessionProtected({ enforce: true })
    @Post('list')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Нормы планов портала с историей',
        description:
            'Все версии норм портала: личные и «для всех», по показателю и ' +
            'дате начала, с состоянием на сегодня портала (действует, ' +
            'заменена, будущая), и что действует сегодня у каждого ' +
            'сотрудника продаж периметра по каждому показателю с нормами ' +
            '(acting: личная, «для всех» или нормы нет — тем же правилом, ' +
            'что расчёт плана). Первое обращение после включения настройки ' +
            'переносит планы из полей пользователя в личные нормы «действует ' +
            'всегда» и применяет журнал сохранений старым окном планов. ' +
            'Только с правом настраивать планы (403) и только своего ' +
            'периметра: личные нормы — сотрудников своих отделов продаж ' +
            '(ЦУП и суперпользователь — всего портала), нормы «для всех» — ' +
            'все.',
    })
    @ApiBody({ type: PlanEditorRequestDto })
    @ApiOkResponse({ type: PlanNormsListResponseDto })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async list(
        @Body() dto: PlanEditorRequestDto,
    ): Promise<PlanNormsListResponseDto> {
        // Настройка читается ОДИН раз: включение между чтениями не отдаст
        // нормы без права и периметра.
        if (!(await this.queries.enabled(dto.domain))) {
            return this.queries.disabledNorms(dto.domain);
        }
        const perimeter = await this.access.assertCanEdit(
            dto.domain,
            dto.requesterUserId,
        );
        return this.queries.listNorms(dto.domain, perimeter);
    }

    @PortalSessionProtected({ viewAs: false, enforce: true })
    @Post('add')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Добавить версию нормы с даты',
        description:
            'Новая версия нормы с даты validFrom: одному сотруднику (userId), ' +
            'сразу нескольким (userIds — каждому своя версия, все одной ' +
            'транзакцией: все или ни одной) или «для всех» (ни того, ни ' +
            'другого); прежние версии остаются (история). Действует версия, ' +
            'начавшая действовать позже (при одной дате — личная). Прошлая ' +
            'дата — правка задним числом: планы прошлых дней пересчитаются. ' +
            'Начинается не позже конца текущего года — в очередь один раз ' +
            'ставится зеркало плана по нормам в поля пользователя. 400 — ' +
            'userId и userIds вместе, пустой список или больше 500. 409 — ' +
            'планы по дням выключены (до проверки права). 403 — хоть один ' +
            'сотрудник вне периметра (ничего не создаётся; при списке текст ' +
            'называет, кто) или норма «для всех» у того, кто видит не всех ' +
            'сотрудников продаж портала.',
    })
    @ApiBody({ type: PlanNormAddRequestDto })
    @ApiOkResponse({ type: PlanNormAddResponseDto })
    @ApiBadRequestResponse({
        description:
            'Тело не прошло проверку — текст по-русски, например: ' +
            `«${PLAN_VALIDATION_MESSAGES.normUserIdsWithUserId}», ` +
            `«${PLAN_VALIDATION_MESSAGES.normUserIdsEmpty}», ` +
            `«${PLAN_VALIDATION_MESSAGES.normUserIdsMax}».`,
    })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async add(
        @Body() dto: PlanNormAddRequestDto,
    ): Promise<PlanNormAddResponseDto> {
        const targets = planNormTargetsOf(dto);
        await this.edits.assertEnabled(dto.domain);
        const perimeter = await this.access.assertCanEdit(
            dto.domain,
            dto.requesterUserId,
        );
        assertPlanPerimeterTargets(perimeter, targets);
        const { record, mirrorQueued } = await this.edits.addNorms(dto.domain, {
            targets,
            code: dto.code,
            unit: dto.periodUnit,
            value: dto.value,
            validFrom: dto.validFrom,
            editorUserId: Number(dto.requesterUserId),
        });
        const norms = await this.queries.normDtos(dto.domain, record);
        return { norm: norms[0], norms, mirrorQueued };
    }

    @PortalSessionProtected({ viewAs: false, enforce: true })
    @Post('delete')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Удалить будущую версию нормы',
        description:
            'Удаляет версию, которая ещё не действует (дата начала позже ' +
            'сегодня портала). Действующую и прошлые версии удалить нельзя ' +
            '(409) — план меняет новая версия с нужной даты. 404 — версии нет. ' +
            '409 — планы по дням выключены (до проверки права). 403 — норма ' +
            'вне периметра (как у добавления).',
    })
    @ApiBody({ type: PlanNormDeleteRequestDto })
    @ApiOkResponse({ type: PlanNormDeleteResponseDto })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async delete(
        @Body() dto: PlanNormDeleteRequestDto,
    ): Promise<PlanNormDeleteResponseDto> {
        await this.edits.assertEnabled(dto.domain);
        const perimeter = await this.access.assertCanEdit(
            dto.domain,
            dto.requesterUserId,
        );
        const { record, mirrorQueued } = await this.edits.deleteNorm(
            dto.domain,
            dto.id,
            perimeter,
        );
        return {
            norm: toNormDto(record, PLAN_NORM_FUTURE_STATE),
            mirrorQueued,
        };
    }

    @PortalSessionProtected({ viewAs: false, enforce: true })
    @Post('import-legacy')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Первый перенос планов из полей пользователя',
        description:
            'Только первый перенос: если у портала ещё нет норм — значения ' +
            'UF_USR_A_SALES_PLAN_* всех сотрудников становятся их личными ' +
            'месячными нормами «действует всегда» (ставка прежнего счёта: ' +
            'значение ÷ 1 / 3 / 12 по периоду из конфига; пустое поле — ' +
            'нормы нет); по показателю, где у всех активных сотрудников ' +
            'продаж одно и то же значение, — одной нормой «для всех» ' +
            '«действует всегда» (у кого вне отделов продаж значение другое ' +
            '— личной). Нормы уже есть — alreadyImported = true, ничего не ' +
            'меняется. Обычно делается само при первом обращении после ' +
            'включения (любым чтением плана), поэтому периметр здесь не ' +
            'проверяется — только право. 409 — настройка выключена (до ' +
            'проверки права).',
    })
    @ApiBody({ type: PlanEditorRequestDto })
    @ApiOkResponse({ type: PlanLegacyImportResponseDto })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async importLegacy(
        @Body() dto: PlanEditorRequestDto,
    ): Promise<PlanLegacyImportResponseDto> {
        await this.edits.assertEnabled(dto.domain);
        await this.access.assertCanEditWithoutPerimeter(
            dto.domain,
            dto.requesterUserId,
        );
        return this.queries.importLegacy(
            dto.domain,
            Number(dto.requesterUserId),
        );
    }
}
