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
import { assertPlanPerimeter } from '../../domain/plan-perimeter.util';
import { toNormDto } from '../domain/plan-days.presenter';
import { PLAN_NORM_STATUS } from '../domain/plan-norm-status.util';
import { PlanEditorRequestDto } from '../dto/plan-days-common.dto';
import { PlanLegacyImportResponseDto } from '../dto/plan-legacy-import.dto';
import {
    PlanNormAddRequestDto,
    PlanNormAddResponseDto,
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
            'заменена, будущая). Первое обращение после включения настройки ' +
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
            'Новая версия нормы для сотрудника или «для всех» с даты ' +
            'validFrom; прежние версии остаются (история). Действует версия, ' +
            'начавшая действовать позже (при одной дате — личная). Прошлая ' +
            'дата — правка задним числом: планы прошлых дней пересчитаются. ' +
            'Начинается не позже конца текущего года — в очередь ставится ' +
            'зеркало плана по нормам в поля пользователя. 409 — планы по ' +
            'дням выключены (до проверки права). 403 — сотрудник вне ' +
            'периметра или норма «для всех» у того, кто видит не всех ' +
            'сотрудников продаж портала.',
    })
    @ApiBody({ type: PlanNormAddRequestDto })
    @ApiOkResponse({ type: PlanNormAddResponseDto })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async add(
        @Body() dto: PlanNormAddRequestDto,
    ): Promise<PlanNormAddResponseDto> {
        await this.edits.assertEnabled(dto.domain);
        const perimeter = await this.access.assertCanEdit(
            dto.domain,
            dto.requesterUserId,
        );
        assertPlanPerimeter(perimeter, dto.userId ?? null);
        const { record, mirrorQueued } = await this.edits.addNorm(dto.domain, {
            userId: dto.userId ?? null,
            code: dto.code,
            unit: dto.periodUnit,
            value: dto.value,
            validFrom: dto.validFrom,
            editorUserId: Number(dto.requesterUserId),
        });
        return {
            norm: await this.queries.normDto(dto.domain, record),
            mirrorQueued,
        };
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
            norm: toNormDto(record, PLAN_NORM_STATUS.future),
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
            'нормы нет). Нормы уже есть — alreadyImported = true, ничего не ' +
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
