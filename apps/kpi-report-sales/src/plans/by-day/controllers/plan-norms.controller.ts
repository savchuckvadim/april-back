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
import { toNormDto } from '../domain/plan-days.presenter';
import { PLAN_NORM_STATUS } from '../domain/plan-norm-status.util';
import {
    PlanDomainRequestDto,
    PlanEditorRequestDto,
} from '../dto/plan-days-common.dto';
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
 * версий с историей, новая версия с даты, удаление будущей версии, перенос
 * или сверка полей пользователя по кнопке. Под сессией портала: читает
 * тот, кто видит отчёт; правит — руководитель ОП или ЦУП и
 * суперпользователь (серверный двойник фронтового права PLANS_CONFIGURE),
 * автор — пользователь сессии. Выключенная настройка: список пуст
 * (enabled = false), правки — 409.
 */
@ApiTags('Sales Plans')
@Controller('kpi-report/plans/norms')
export class PlanNormsController {
    constructor(
        private readonly queries: PlanDaysQueryService,
        private readonly edits: PlanDaysEditService,
        private readonly access: PlanEditAccessService,
    ) {}

    @PortalSessionProtected()
    @Post('list')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Нормы планов портала с историей',
        description:
            'Все версии норм портала: личные и «для всех», по показателю и ' +
            'дате начала, с состоянием на сегодня портала (действует, ' +
            'заменена, будущая). Первое обращение после включения настройки ' +
            'переносит планы из полей пользователя в нормы «действует ' +
            'всегда», после повторного включения — сверяет поля с нормами.',
    })
    @ApiBody({ type: PlanDomainRequestDto })
    @ApiOkResponse({ type: PlanNormsListResponseDto })
    async list(
        @Body() dto: PlanDomainRequestDto,
    ): Promise<PlanNormsListResponseDto> {
        return this.queries.listNorms(dto.domain);
    }

    @PortalSessionProtected({ viewAs: false })
    @Post('add')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Добавить версию нормы с даты',
        description:
            'Новая версия нормы для сотрудника или «для всех» с даты ' +
            'validFrom; прежние версии остаются (история). Действует версия, ' +
            'начавшая действовать позже (при одной дате — личная). Прошлая ' +
            'дата — правка задним числом: планы прошлых дней пересчитаются. ' +
            'Задевает текущий месяц — в очередь ставится зеркало месячного ' +
            'плана по нормам в поля пользователя. 409 — планы по дням ' +
            'выключены.',
    })
    @ApiBody({ type: PlanNormAddRequestDto })
    @ApiOkResponse({ type: PlanNormAddResponseDto })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async add(
        @Body() dto: PlanNormAddRequestDto,
    ): Promise<PlanNormAddResponseDto> {
        await this.access.assertCanEdit(dto.domain, dto.requesterUserId);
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

    @PortalSessionProtected({ viewAs: false })
    @Post('delete')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Удалить будущую версию нормы',
        description:
            'Удаляет версию, которая ещё не действует (дата начала позже ' +
            'сегодня портала). Действующую и прошлые версии удалить нельзя ' +
            '(409) — план меняет новая версия с нужной даты. 404 — версии нет.',
    })
    @ApiBody({ type: PlanNormDeleteRequestDto })
    @ApiOkResponse({ type: PlanNormDeleteResponseDto })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async delete(
        @Body() dto: PlanNormDeleteRequestDto,
    ): Promise<PlanNormDeleteResponseDto> {
        await this.access.assertCanEdit(dto.domain, dto.requesterUserId);
        const { record, mirrorQueued } = await this.edits.deleteNorm(
            dto.domain,
            dto.id,
        );
        return {
            norm: toNormDto(record, PLAN_NORM_STATUS.future),
            mirrorQueued,
        };
    }

    @PortalSessionProtected({ viewAs: false })
    @Post('import-legacy')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Перенести или сверить планы из полей пользователя',
        description:
            'Если переноса ещё не было — разовый перенос значений ' +
            'UF_USR_A_SALES_PLAN_* всех сотрудников в месячные нормы ' +
            '«действует всегда» (ставка прежнего счёта: значение ÷ 1 / 3 / 12 ' +
            'по периоду из конфига; одинаковый показатель у всех — норма «для ' +
            'всех»). Иначе — принудительная сверка: поле, изменённое в обход ' +
            'норм, становится личной нормой с начала текущего месяца. Обычно ' +
            'делается само при первом обращении после включения. 409 — ' +
            'настройка выключена.',
    })
    @ApiBody({ type: PlanEditorRequestDto })
    @ApiOkResponse({ type: PlanLegacyImportResponseDto })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async importLegacy(
        @Body() dto: PlanEditorRequestDto,
    ): Promise<PlanLegacyImportResponseDto> {
        await this.access.assertCanEdit(dto.domain, dto.requesterUserId);
        return this.queries.importLegacy(
            dto.domain,
            Number(dto.requesterUserId),
        );
    }
}
