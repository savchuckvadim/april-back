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
import { KpiSheetCheckService } from '../services/kpi-sheet-check.service';
import { KpiSheetJobsService } from '../services/kpi-sheet-jobs.service';
import { KpiSheetStatusService } from '../services/kpi-sheet-status.service';
import {
    KpiSheetCheckResponseDto,
    KpiSheetWriteResponseDto,
} from './dto/kpi-sheet-actions.dto';
import {
    KpiSheetDomainDto,
    KpiSheetStatusQueryDto,
    KpiSheetWriteDto,
} from './dto/kpi-sheet-request.dto';
import { KpiSheetPortalListResponseDto } from './dto/kpi-sheet-list.dto';
import { KpiSheetStatusResponseDto } from './dto/kpi-sheet-status.dto';

const BAD_PERIOD =
    'Период задан неверно: не день YYYY-MM-DD в 2020–2100 годах, начало ' +
    'позже конца, задан только один край или диапазон шире предела.';
const NO_PORTAL = 'Портал с таким доменом не найден.';

/**
 * Запись KPI в Google-таблицу клиента: состояние дней, общий список
 * порталов с таблицами, «Проверить доступ» (синхронно, только Google) и
 * «Записать сейчас» (джоба в очередь kpi-google-sheet, пишет воркер
 * kpi-report-sales). Только SUPER_USER. Настройки портала правятся общими
 * ручками настроек приложений. Подключается только в apps/admin
 * (`KpiSheetAdminModule`).
 */
@ApiTags('KPI Google Sheet Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_USER)
@Controller('admin/kpi-sheet')
export class KpiSheetAdminController {
    constructor(
        private readonly statuses: KpiSheetStatusService,
        private readonly checks: KpiSheetCheckService,
        private readonly jobs: KpiSheetJobsService,
    ) {}

    @ApiOperation({
        summary: 'Состояние записи в Google-таблицу портала',
        description:
            'Разобранные настройки портала (включено, ID таблицы и ссылка, ' +
            'лист, сегодня каждый час, сколько дней перезаписывать), есть ли ' +
            'на сервере ключ служебной учётной записи и её адрес, пойдут ли ' +
            'запросы через прокси, включены ли хранилище показателей и планы ' +
            'по дням; по каждому дню периода — записан ли он (ok / error / ' +
            'missing), строк, когда, ошибка и итог записи. Только база и файл ' +
            'ключа, к Google не ходит. Период — не шире 400 дней.',
    })
    @ApiOkResponse({
        description: 'Настройки, ключ, сводка и дни периода по порядку.',
        type: KpiSheetStatusResponseDto,
    })
    @ApiBadRequestResponse({ description: BAD_PERIOD })
    @ApiNotFoundResponse({ description: NO_PORTAL })
    @Get('status')
    async status(
        @Query() query: KpiSheetStatusQueryDto,
    ): Promise<KpiSheetStatusResponseDto> {
        return this.statuses.status(query.domain, query.from, query.to);
    }

    @ApiOperation({
        summary: 'Порталы с Google-таблицами',
        description:
            'Все порталы, у которых запись в таблицу включена или ссылка ' +
            'указана: включено ли, таблица, лист, сегодня каждый час, ' +
            'последний записанный день и последняя ошибка (если после неё не ' +
            'записан более поздний день). Сверху — ключ и адрес служебной ' +
            'учётной записи. Только база.',
    })
    @ApiOkResponse({
        description: 'Ключ, адрес учётной записи и порталы.',
        type: KpiSheetPortalListResponseDto,
    })
    @Get('list')
    async list(): Promise<KpiSheetPortalListResponseDto> {
        return this.statuses.list();
    }

    @ApiOperation({
        summary: 'Проверить доступ к таблице',
        description:
            'Синхронно и только Google: открыть файл из настроек портала ' +
            '(название), найти наш лист (нет — создать с шапкой: подписи, ' +
            'скрытая строка кодов, скрытая колонка ключей, формат даты) и ' +
            'сделать ПРОБНУЮ запись в служебную ячейку нашего листа — права ' +
            '«Читатель» вместо «Редактор» видны сразу. Ответ — через прокси ' +
            'ли, за сколько мс и сколько запросов; отказ — кодом причины и ' +
            'текстом, что сделать (дать адресу права «Редактор», ссылка ' +
            'неверна, ключа нет). Ошибка Google — не 500, а ok = false.',
    })
    @ApiBody({ type: KpiSheetDomainDto, description: 'Портал.' })
    @ApiOkResponse({
        description: 'Итог проверки и шаги, которые успели пройти.',
        type: KpiSheetCheckResponseDto,
    })
    @ApiNotFoundResponse({ description: NO_PORTAL })
    @HttpCode(200)
    @Post('check')
    async check(
        @Body() dto: KpiSheetDomainDto,
    ): Promise<KpiSheetCheckResponseDto> {
        return this.checks.check(dto.domain);
    }

    @ApiOperation({
        summary: 'Записать в таблицу сейчас',
        description:
            'Ставит запись дней портала в очередь kpi-google-sheet и сразу ' +
            'отвечает; пишет воркер kpi-report-sales. Без from/to — окно ' +
            'ночной записи (от «сегодня минус N» по вчера). Пишутся только ' +
            'дни, готовые в хранилище показателей (остальные — ошибкой дня); ' +
            'сегодняшний — после дочитки хранилища. Работает и при выключенной ' +
            'ночной записи, если таблица задана. Если у портала уже идёт или ' +
            'ждёт запись — новая не ставится (already-running).',
    })
    @ApiBody({
        type: KpiSheetWriteDto,
        description: 'Портал и, по желанию, дни записи.',
    })
    @ApiOkResponse({
        description: 'Поставлена ли запись (или почему нет).',
        type: KpiSheetWriteResponseDto,
    })
    @ApiBadRequestResponse({ description: BAD_PERIOD })
    @ApiNotFoundResponse({ description: NO_PORTAL })
    @HttpCode(200)
    @Post('write')
    async write(
        @Body() dto: KpiSheetWriteDto,
    ): Promise<KpiSheetWriteResponseDto> {
        return this.jobs.write({
            domain: dto.domain,
            ...(dto.from ? { from: dto.from } : {}),
            ...(dto.to ? { to: dto.to } : {}),
        });
    }
}
