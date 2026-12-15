import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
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
 * версий с историей, новая версия с даты, удаление будущей версии, разовый
 * перенос полей пользователя по кнопке. Права — те же, что у сохранения
 * планов в полях (`PlansController`): доступ гейтит фронт (руководители),
 * автор правки — editorUserId. Выключенная настройка: список пуст
 * (enabled = false), правки — 409.
 */
@ApiTags('Sales Plans')
@Controller('kpi-report/plans/norms')
export class PlanNormsController {
    constructor(
        private readonly queries: PlanDaysQueryService,
        private readonly edits: PlanDaysEditService,
    ) {}

    @Post('list')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Нормы планов портала с историей',
        description:
            'Все версии норм портала: личные и «для всех», по показателю и ' +
            'дате начала, с состоянием на сегодня портала (действует, ' +
            'заменена, будущая). Первое обращение после включения настройки ' +
            'переносит планы из полей пользователя в нормы «действует ' +
            'всегда».',
    })
    @ApiBody({ type: PlanDomainRequestDto })
    @ApiOkResponse({ type: PlanNormsListResponseDto })
    async list(
        @Body() dto: PlanDomainRequestDto,
    ): Promise<PlanNormsListResponseDto> {
        return this.queries.listNorms(dto.domain);
    }

    @Post('add')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Добавить версию нормы с даты',
        description:
            'Новая версия нормы для сотрудника или «для всех» с даты ' +
            'validFrom; прежние версии остаются (история). Прошлая дата — ' +
            'правка задним числом: планы прошлых дней пересчитаются. Если ' +
            'версия задевает текущий месяц, действующий месячный план ' +
            'записывается в поля пользователя (зеркало). 409 — планы по ' +
            'дням на портале выключены.',
    })
    @ApiBody({ type: PlanNormAddRequestDto })
    @ApiOkResponse({ type: PlanNormAddResponseDto })
    async add(
        @Body() dto: PlanNormAddRequestDto,
    ): Promise<PlanNormAddResponseDto> {
        const { record, mirroredUsers } = await this.edits.addNorm(dto.domain, {
            userId: dto.userId ?? null,
            code: dto.code,
            unit: dto.periodUnit,
            value: dto.value,
            validFrom: dto.validFrom,
            editorUserId: dto.editorUserId ?? null,
        });
        return {
            norm: await this.queries.normDto(dto.domain, record),
            mirroredUsers,
        };
    }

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
    async delete(
        @Body() dto: PlanNormDeleteRequestDto,
    ): Promise<PlanNormDeleteResponseDto> {
        const { record, mirroredUsers } = await this.edits.deleteNorm(
            dto.domain,
            dto.id,
            dto.editorUserId ?? null,
        );
        return {
            norm: toNormDto(record, PLAN_NORM_STATUS.future),
            mirroredUsers,
        };
    }

    @Post('import-legacy')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Перенести планы из полей пользователя в нормы',
        description:
            'Разовый перенос значений UF_USR_A_SALES_PLAN_* всех сотрудников ' +
            'в личные месячные нормы «действует всегда» (ставка прежнего ' +
            'счёта: значение ÷ 1 / 3 / 12 по периоду из конфига планов). ' +
            'Обычно делается сам при первом обращении после включения ' +
            'настройки; повторный вызов ничего не дублирует и возвращает ' +
            'отметку прошлого переноса. 409 — настройка выключена.',
    })
    @ApiBody({ type: PlanEditorRequestDto })
    @ApiOkResponse({ type: PlanLegacyImportResponseDto })
    async importLegacy(
        @Body() dto: PlanEditorRequestDto,
    ): Promise<PlanLegacyImportResponseDto> {
        return this.queries.importLegacy(dto.domain, dto.editorUserId ?? null);
    }
}
