import {
    Body,
    ConflictException,
    Controller,
    HttpCode,
    Post,
} from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PBXService } from '@/modules/pbx';
import { PlansConfigService } from './services/plans-config.service';
import { PlanUserFieldsService } from './domain/plan-user-fields.service';
import { PlanTargetsService } from './domain/plan-targets.service';
import { ReportViewSettingsReader } from '../report';
import { PlansByDayReader } from './by-day/services/plans-by-day.reader';
import {
    visiblePlanCatalog,
    visiblePlansConfig,
} from './domain/visible-plan-indicators.util';
import {
    PlansConfigGetRequestDto,
    PlansConfigGetResponseDto,
    PlansConfigSaveRequestDto,
    PlansConfigSaveResponseDto,
} from './dto/plans-config.dto';
import {
    PlanTargetsGetRequestDto,
    PlanTargetsGetResponseDto,
    PlanTargetsSaveRequestDto,
    PlanTargetsSaveResponseDto,
} from './dto/plan-targets.dto';

/**
 * Планы руководителя (целевые показатели сотрудников).
 *
 * Значения планов живут в Bitrix user-полях UF_USR_A_SALES_PLAN_*
 * (доустанавливаются находу перед сохранением); портальный конфиг
 * (включённые показатели, свои имена, период-типы) — строка-сентинел
 * report_settings (bxUserId=0). Достижение (факт/план) считает фронт
 * из уже загруженных отчётов. Доступ к настройке гейтится фронтом
 * (руководители); ручки лёгкие и синхронные.
 */
@ApiTags('Sales Plans')
@Controller('kpi-report/plans')
export class PlansController {
    constructor(
        private readonly pbx: PBXService,
        private readonly config: PlansConfigService,
        private readonly viewSettings: ReportViewSettingsReader,
        private readonly plansByDay: PlansByDayReader,
    ) {}

    @Post('config/get')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Каталог показателей + конфиг планов портала',
        description:
            'Каталог фиксированный (истинная типизация); конфиг — включённые ' +
            'показатели, свои имена, период-типы. Дефолт — всё выключено. ' +
            'Показатели, чья колонка факта есть только при настройке вида ' +
            'отчёта (например, «Звонки по решению»), отдаются лишь порталам с ' +
            'этой настройкой. plansByDay — включены ли планы по дням: тогда ' +
            'план берётся из норм (ручки kpi-report/plans/norms, days, ' +
            'period и поле plans ответа отчёта), а не из полей пользователя.',
    })
    @ApiBody({ type: PlansConfigGetRequestDto })
    @ApiOkResponse({ type: PlansConfigGetResponseDto })
    async getConfig(
        @Body() dto: PlansConfigGetRequestDto,
    ): Promise<PlansConfigGetResponseDto> {
        const [config, view, plansByDay] = await Promise.all([
            this.config.getConfig(dto.domain),
            this.viewSettings.read(dto.domain),
            this.plansByDay.enabled(dto.domain),
        ]);
        return {
            catalog: visiblePlanCatalog(view),
            config: visiblePlansConfig(config, view),
            plansByDay,
        };
    }

    @Post('config/save')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Сохранить конфиг планов портала',
        description:
            'Настройка руководителя: какие показатели включены, свои ' +
            'названия, период задания плана. Показатели, скрытые у портала ' +
            'настройкой вида отчёта, из запроса не принимаются и сохраняют ' +
            'прежние значения.',
    })
    @ApiBody({ type: PlansConfigSaveRequestDto })
    @ApiOkResponse({ type: PlansConfigSaveResponseDto })
    async saveConfig(
        @Body() dto: PlansConfigSaveRequestDto,
    ): Promise<PlansConfigSaveResponseDto> {
        const view = await this.viewSettings.read(dto.domain);
        const config = await this.config.saveConfig(
            dto.domain,
            visiblePlansConfig(dto.config, view),
        );
        return { config: visiblePlansConfig(config, view) };
    }

    @Post('targets/get')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Планы сотрудников (из Bitrix user-полей)',
        description:
            'Читает UF_USR_A_SALES_PLAN_* одним user.get; не заданные ' +
            'планы — null (в т.ч. если поля ещё не установлены).',
    })
    @ApiBody({ type: PlanTargetsGetRequestDto })
    @ApiOkResponse({ type: PlanTargetsGetResponseDto })
    async getTargets(
        @Body() dto: PlanTargetsGetRequestDto,
    ): Promise<PlanTargetsGetResponseDto> {
        const { bitrix } = await this.pbx.init(dto.domain);
        const targets = await new PlanTargetsService(bitrix).getTargets(
            dto.userIds,
        );
        return { targets };
    }

    @Post('targets/save')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Сохранить планы сотрудников',
        description:
            'Перед записью доустанавливает недостающие плановые user-поля ' +
            '(идемпотентно); изменения пишутся батчем — один user.update ' +
            'на сотрудника. При включённых планах по дням — 409: план ' +
            'меняется нормами, а поля пишет зеркало.',
    })
    @ApiBody({ type: PlanTargetsSaveRequestDto })
    @ApiOkResponse({ type: PlanTargetsSaveResponseDto })
    async saveTargets(
        @Body() dto: PlanTargetsSaveRequestDto,
    ): Promise<PlanTargetsSaveResponseDto> {
        if (await this.plansByDay.enabled(dto.domain)) {
            throw new ConflictException(
                'На портале планы ведутся по дням — меняйте нормы в разделе ' +
                    '«Планы»; поля пользователя обновляются сами.',
            );
        }
        const { bitrix } = await this.pbx.init(dto.domain);
        await new PlanUserFieldsService(
            dto.domain,
            this.pbx,
            bitrix,
        ).ensureInstalled();
        const updatedUsers = await new PlanTargetsService(bitrix).saveTargets(
            dto.targets,
        );
        return { updatedUsers };
    }
}
