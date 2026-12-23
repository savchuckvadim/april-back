import {
    Body,
    Controller,
    Get,
    HttpCode,
    Post,
    Query,
    UseGuards,
} from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBearerAuth,
    ApiBody,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiServiceUnavailableResponse,
    ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard, Role, Roles, RolesGuard } from '@lib/auth';
import { KPI_TASK_STORE_SCHEMA_MISSING_MESSAGE } from '../lib/kpi-task-store-errors.util';
import { KpiTaskStoreJobsService } from '../services/kpi-task-store-jobs.service';
import { KpiTaskStoreStatusService } from '../services/kpi-task-store-status.service';
import {
    KpiTaskStoreDomainDto,
    KpiTaskStoreReloadDto,
} from './dto/kpi-task-store-request.dto';
import {
    KpiTaskStoreReloadResponseDto,
    KpiTaskStoreStatusResponseDto,
} from './dto/kpi-task-store-response.dto';

const NO_PORTAL = 'Портал с таким доменом не найден.';
const NO_DOMAIN = 'Домен не задан.';
const BAD_RELOAD = 'Домен не задан или «что перечитать» не full и не open.';

/**
 * Хранилище задач группы обзвона: состояние загрузки и перечитка. Только
 * SUPER_USER. Загрузка здесь не идёт — ручка перечитки ставит джобу в свою
 * очередь kpi-task-store, перечитывает воркер kpi-report-sales.
 * Подключается только в apps/admin (`KpiTaskStoreAdminModule`).
 */
@ApiTags('KPI Task Store Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_USER)
@Controller('admin/kpi-task-store')
export class KpiTaskStoreAdminController {
    constructor(
        private readonly statuses: KpiTaskStoreStatusService,
        private readonly jobs: KpiTaskStoreJobsService,
    ) {}

    @ApiOperation({
        summary: 'Состояние хранилища задач группы обзвона',
        description:
            'Режим задач в базе и интервал дочитки из настроек портала; ' +
            'строка загрузки: для какой группы обзвона загружено, до какого ' +
            'времени изменения дочитано, когда были последние удачные полная ' +
            'перечитка, ночная перечитка открытых и дочитка, статус ' +
            'последнего прохода и текст ошибки; сколько строк задач лежит в ' +
            'базе, из них открытых и просроченных на момент ответа. Только ' +
            'чтение базы, Битрикс не трогается.',
    })
    @ApiOkResponse({
        description: 'Настройки, строка загрузки и числа базы.',
        type: KpiTaskStoreStatusResponseDto,
    })
    @ApiBadRequestResponse({ description: NO_DOMAIN })
    @ApiNotFoundResponse({ description: NO_PORTAL })
    @ApiServiceUnavailableResponse({
        description: KPI_TASK_STORE_SCHEMA_MISSING_MESSAGE,
    })
    @Get('status')
    async status(
        @Query() query: KpiTaskStoreDomainDto,
    ): Promise<KpiTaskStoreStatusResponseDto> {
        return this.statuses.status(query.domain);
    }

    @ApiOperation({
        summary: 'Перечитать задачи группы обзвона',
        description:
            'Ставит проход в очередь хранилища задач: full — полная ' +
            'перечитка всех задач группы (строки, которых в Битриксе больше ' +
            'нет или которые ушли в другую группу, удаляются только после ' +
            'удачного прохода целиком; на большом портале — сотни запросов к ' +
            'Битриксу подряд, запускать в тихое время); open — перечитка ' +
            'открытых задач группы (открытые в базе, но не найденные в ' +
            'проходе, дочитываются по id). Проход идёт и при выключенном ' +
            'режиме — так можно загрузить базу заранее, до «Сверки». Если у ' +
            'портала уже ждёт или идёт перечитка — новая не ставится ' +
            '(status = already-running). Ручка отвечает сразу, до прохода; ' +
            'итог — в состоянии хранилища задач.',
    })
    @ApiBody({
        type: KpiTaskStoreReloadDto,
        description: 'Портал и что перечитать.',
    })
    @ApiOkResponse({
        description: 'Поставлен ли проход и какой (или почему нет).',
        type: KpiTaskStoreReloadResponseDto,
    })
    @ApiBadRequestResponse({ description: BAD_RELOAD })
    @ApiNotFoundResponse({ description: NO_PORTAL })
    @HttpCode(200)
    @Post('reload')
    async reload(
        @Body() dto: KpiTaskStoreReloadDto,
    ): Promise<KpiTaskStoreReloadResponseDto> {
        return this.jobs.reload({ domain: dto.domain, scope: dto.scope });
    }
}
