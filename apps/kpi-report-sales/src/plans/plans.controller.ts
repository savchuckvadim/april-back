import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import {
    ApiBody,
    ApiForbiddenResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { PortalSessionProtected, type PortalSessionRequest } from '@lib/auth';
import { PlansConfigService } from './services/plans-config.service';
import { ReportViewSettingsReader } from '../report';
import { PlansByDayReader } from './by-day/services/plans-by-day.reader';
import {
    PLAN_EDIT_FORBIDDEN_MESSAGE,
    PlanEditAccessService,
} from './services/plan-edit-access.service';
import { PlanConfigSaveService } from './services/plan-config-save.service';
import { PlanTargetsReadService } from './services/plan-targets-read.service';
import { PlanTargetsSaveService } from './services/plan-targets-save.service';
import { planJournalAuthor } from './domain/plan-journal-author.util';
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
 * из уже загруженных отчётов. Ручки — под сессией портала без
 * принудительной проверки (старый фронт): в режиме
 * PORTAL_SESSION_GUARD_MODE=report guard ключ и requesterUserId только
 * сверяет и пишет несовпадение в журнал, запрос проходит. Сохранение
 * конфига и планов — как на проде: requesterUserId необязателен (null —
 * то же); прислан — право PLANS_CONFIGURE (суперпользователь или
 * руководитель ОП / ЦУП) по присланному id, без периметра; нет — без
 * проверки, строка в журнал. При планах по дням чтение планов — план
 * текущего периода по нормам, сохранение — журнал в нормы, смена периода
 * в конфиге ставит зеркало полей; при выключенных и уже заведённых нормах
 * сохранение и смена периода тоже пишутся в журнал.
 */
@ApiTags('Sales Plans')
@Controller('kpi-report/plans')
export class PlansController {
    constructor(
        private readonly config: PlansConfigService,
        private readonly viewSettings: ReportViewSettingsReader,
        private readonly plansByDay: PlansByDayReader,
        private readonly access: PlanEditAccessService,
        private readonly configSave: PlanConfigSaveService,
        private readonly targetsRead: PlanTargetsReadService,
        private readonly targetsSave: PlanTargetsSaveService,
    ) {}

    @PortalSessionProtected()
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

    @PortalSessionProtected({ viewAs: false })
    @Post('config/save')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Сохранить конфиг планов портала',
        description:
            'Настройка руководителя: какие показатели включены, свои ' +
            'названия, период задания плана. Показатели, скрытые у портала ' +
            'настройкой вида отчёта, из запроса не принимаются и сохраняют ' +
            'прежние значения. Смена периода задания плана: при планах по ' +
            'дням — в очередь зеркало полей пользователя (значение поля — ' +
            'план текущего месяца, квартала или года по нормам); при ' +
            'выключенных, если нормы уже есть, — текущие значения полей ' +
            'этого показателя пишутся в журнал с новым периодом. ' +
            'requesterUserId необязателен: прислан — проверка права (403), ' +
            'нет — как раньше, без проверки.',
    })
    @ApiBody({ type: PlansConfigSaveRequestDto })
    @ApiOkResponse({ type: PlansConfigSaveResponseDto })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async saveConfig(
        @Body() dto: PlansConfigSaveRequestDto,
        @Req() request: PortalSessionRequest,
    ): Promise<PlansConfigSaveResponseDto> {
        await this.access.assertCanEditIfKnown(
            'config/save',
            dto.domain,
            dto.requesterUserId,
        );
        const config = await this.configSave.save(
            dto.domain,
            dto.config,
            planJournalAuthor(dto.requesterUserId, request),
        );
        return { config };
    }

    @PortalSessionProtected()
    @Post('targets/get')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Планы сотрудников для окна планов',
        description:
            'Планы по дням выключены — как раньше: UF_USR_A_SALES_PLAN_* ' +
            'одним user.get; не заданные планы — null (в т.ч. если поля ещё ' +
            'не установлены). Включены — план текущего периода задания ' +
            'плана (месяц, квартал или год из конфига) по нормам, целым — ' +
            'то же число, что зеркало пишет в поля; нормы нет — null; ' +
            'расчёт не удался — поля пользователя.',
    })
    @ApiBody({ type: PlanTargetsGetRequestDto })
    @ApiOkResponse({ type: PlanTargetsGetResponseDto })
    async getTargets(
        @Body() dto: PlanTargetsGetRequestDto,
    ): Promise<PlanTargetsGetResponseDto> {
        return {
            targets: await this.targetsRead.get(dto.domain, dto.userIds),
        };
    }

    @PortalSessionProtected({ viewAs: false })
    @Post('targets/save')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Сохранить планы сотрудников',
        description:
            'Планы по дням выключены — как раньше: недостающие плановые ' +
            'user-поля доустанавливаются, изменения пишутся батчем (один ' +
            'user.update на сотрудника); если у портала уже есть нормы, ' +
            'после записи полей сохранение пишется и в журнал — при ' +
            'включении станет личными нормами. Включены — поля напрямую не ' +
            'пишутся: сохранение становится личными нормами (срок — период ' +
            'из конфига, с начала периода или с даты последней нормы в нём, ' +
            'не позже дня сохранения), поля запишет зеркало. Сотрудник и ' +
            'значение — не больше 2 147 483 647. requesterUserId ' +
            'необязателен: прислан — проверка права (403), нет — как ' +
            'раньше, без проверки.',
    })
    @ApiBody({ type: PlanTargetsSaveRequestDto })
    @ApiOkResponse({ type: PlanTargetsSaveResponseDto })
    @ApiForbiddenResponse({ description: PLAN_EDIT_FORBIDDEN_MESSAGE })
    async saveTargets(
        @Body() dto: PlanTargetsSaveRequestDto,
        @Req() request: PortalSessionRequest,
    ): Promise<PlanTargetsSaveResponseDto> {
        await this.access.assertCanEditIfKnown(
            'targets/save',
            dto.domain,
            dto.requesterUserId,
        );
        const updatedUsers = await this.targetsSave.save(
            dto.domain,
            dto.targets,
            planJournalAuthor(dto.requesterUserId, request),
        );
        return { updatedUsers };
    }
}
