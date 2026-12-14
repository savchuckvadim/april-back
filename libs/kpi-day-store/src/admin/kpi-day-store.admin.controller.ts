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
    ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard, Role, Roles, RolesGuard } from '@lib/auth';
import { KpiDayStoreJobsService } from '../services/kpi-day-store-jobs.service';
import { KpiDayStoreStatusService } from '../services/kpi-day-store-status.service';
import { KpiDayStoreJobsResponseDto } from './dto/kpi-day-store-jobs.dto';
import {
    KpiDayStorePeriodDto,
    KpiDayStoreResyncDto,
} from './dto/kpi-day-store-period.dto';
import { KpiDayStoreStatusResponseDto } from './dto/kpi-day-store-status.dto';

const BAD_PERIOD =
    'Период задан неверно: не день YYYY-MM-DD в 2020–2100 годах, начало ' +
    'позже конца или диапазон шире предела.';
const NO_PORTAL = 'Портал с таким доменом не найден.';

/**
 * Хранилище показателей KPI по дням (этап 1а): состояние дней, загрузка
 * истории и перечитка. Только SUPER_USER. Загрузка здесь не идёт — ручки
 * ставят джобы в свою очередь хранилища kpi-day-store, грузит воркер
 * kpi-report-sales. Подключается только в apps/admin
 * (`KpiDayStoreAdminModule`).
 */
@ApiTags('KPI Day Store Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_USER)
@Controller('admin/kpi-day-store')
export class KpiDayStoreAdminController {
    constructor(
        private readonly statuses: KpiDayStoreStatusService,
        private readonly jobs: KpiDayStoreJobsService,
    ) {}

    @ApiOperation({
        summary: 'Состояние хранилища показателей по дням',
        description:
            'По каждому дню периода: загружен ли день (ok / error / missing), ' +
            'сколько записей списка «ОП KPI» лежит в хранилище, когда день ' +
            'загружали, закрыт ли он (старше вчерашнего и перечитан ночной ' +
            'задачей), текст ошибки и итог сверки отчёта за этот день. ' +
            'Сверху — сводка по периоду. Только чтение базы, Битрикс не ' +
            'трогается. Период — не шире 400 дней.',
    })
    @ApiOkResponse({
        description: 'Сводка и дни периода по порядку.',
        type: KpiDayStoreStatusResponseDto,
    })
    @ApiBadRequestResponse({ description: BAD_PERIOD })
    @ApiNotFoundResponse({ description: NO_PORTAL })
    @Get('status')
    async status(
        @Query() query: KpiDayStorePeriodDto,
    ): Promise<KpiDayStoreStatusResponseDto> {
        return this.statuses.status(query.domain, query.from, query.to);
    }

    @ApiOperation({
        summary: 'Загрузить историю за период',
        description:
            'Ставит загрузку дней периода в очередь хранилища цепочкой ' +
            'календарных месяцев от свежего к старому: в очереди самый свежий ' +
            'месяц, следующий (более старый) воркер ставит после предыдущего. ' +
            'Дни месяца грузятся по очереди с паузой, тоже от свежего к старому ' +
            '(весь портал, по дате события); закрытые дни, уже загруженные без ' +
            'ошибки, пропускаются. Ошибка дня пишется в его состояние и месяц ' +
            'не останавливает. Если у портала уже идёт или ждёт загрузка — ' +
            'новая не ставится (status = already-running). Ручка отвечает ' +
            'сразу, до загрузки. Период — не шире 24 месяцев. Запускать ночью: ' +
            'каждый день — чтение всех записей дня из Битрикса.',
    })
    @ApiBody({
        type: KpiDayStorePeriodDto,
        description: 'Портал и период загрузки.',
    })
    @ApiOkResponse({
        description:
            'Поставлена ли цепочка месяцев и что в ней (или почему нет).',
        type: KpiDayStoreJobsResponseDto,
    })
    @ApiBadRequestResponse({ description: BAD_PERIOD })
    @ApiNotFoundResponse({ description: NO_PORTAL })
    @HttpCode(200)
    @Post('backfill')
    async backfill(
        @Body() dto: KpiDayStorePeriodDto,
    ): Promise<KpiDayStoreJobsResponseDto> {
        return this.jobs.backfill({
            domain: dto.domain,
            from: dto.from,
            to: dto.to,
        });
    }

    @ApiOperation({
        summary: 'Перечитать дни периода',
        description:
            'Как загрузка истории, но каждый день периода читается из ' +
            'Битрикса заново, в т. ч. закрытые: в хранилище пишется разница ' +
            '(правки и удаления записей подхватываются). Если Битрикс отдал за ' +
            'день пусто или резко меньше, чем лежит в хранилище, день ' +
            'помечается ошибкой и строки не удаляются — обойти можно флагом ' +
            'force. Сегодняшний день перечитывается не чаще раза в 5 минут. ' +
            'Период — не шире 24 месяцев.',
    })
    @ApiBody({
        type: KpiDayStoreResyncDto,
        description: 'Портал, период перечитки и флаг force.',
    })
    @ApiOkResponse({
        description:
            'Поставлена ли цепочка месяцев и что в ней (или почему нет).',
        type: KpiDayStoreJobsResponseDto,
    })
    @ApiBadRequestResponse({ description: BAD_PERIOD })
    @ApiNotFoundResponse({ description: NO_PORTAL })
    @HttpCode(200)
    @Post('resync')
    async resync(
        @Body() dto: KpiDayStoreResyncDto,
    ): Promise<KpiDayStoreJobsResponseDto> {
        return this.jobs.resync({
            domain: dto.domain,
            from: dto.from,
            to: dto.to,
            force: dto.force === true,
        });
    }
}
