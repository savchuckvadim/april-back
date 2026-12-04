import {
    Body,
    Controller,
    Get,
    HttpCode,
    HttpStatus,
    Post,
    Query,
} from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBearerAuth,
    ApiBody,
    ApiConflictResponse,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, Role, Roles, type AuthUser } from '@lib/auth';
import { KPI_RESEND_MODE } from '@lib/event-report-flow';
import { EventReportJournalRefDto } from '../dto/event-report-journal-query.dto';
import {
    KpiResendQueryDto,
    KpiResendStateDto,
    KpiResendWriteDto,
} from '../dto/event-report-kpi-resend.dto';
import { EventReportKpiResendAdminService } from '../services/event-report-kpi-resend-admin.service';
import { EVENT_REPORT_JOURNAL_ADMIN_TAG } from './event-report-journal.controller';

/** «Дослать KPI» по отчёту из журнала — запуск шагов и опрос. */
export const EVENT_REPORT_KPI_RESEND_ADMIN_PATH =
    'admin/event-report-journal/kpi-resend';

/**
 * «Дослать KPI»: только строки «ОП KPI» и «ОП История» по сохранённому
 * отчёту — задача, сделки и комментарии не трогаются. Два шага: предпросмотр
 * (в Битрикс не пишет) и запись (только с confirm = true). Считает воркер
 * event-sales, итог читается опросом. Пишет в Битрикс клиента — только
 * суперпользователь.
 */
@ApiTags(EVENT_REPORT_JOURNAL_ADMIN_TAG)
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller(EVENT_REPORT_KPI_RESEND_ADMIN_PATH)
export class EventReportKpiResendController {
    constructor(private readonly service: EventReportKpiResendAdminService) {}

    @Post('preview')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Дослать KPI: предпросмотр',
        description:
            'Ставит задание: заново строго читает карточки клиента (как ' +
            'отчёт), собирает строки KPI и истории тем же сборщиком, что у ' +
            'отчёта, проверяет, есть ли уже строки с их кодами, и ищет строки ' +
            'по той же привязке ±10 минут от события. В Битрикс не пишет. ' +
            'Сделки не создаются: нет основной сделки — строки без привязки ' +
            'к сделке и предупреждение. Отвечает сразу состоянием «в очереди».',
    })
    @ApiBody({
        type: EventReportJournalRefDto,
        description: 'Портал и номер операции отчёта.',
    })
    @ApiOkResponse({
        description: 'Предпросмотр поставлен (или уже идёт).',
        type: KpiResendStateDto,
    })
    @ApiNotFoundResponse({ description: 'Отчёта нет в журнале.' })
    @ApiConflictResponse({
        description: 'Отчёт сейчас выполняется — дождитесь его итога.',
    })
    preview(
        @Body() dto: EventReportJournalRefDto,
        @CurrentUser() user?: AuthUser,
    ): Promise<KpiResendStateDto> {
        return this.service.start({
            domain: dto.domain.trim(),
            operationId: dto.operationId,
            mode: KPI_RESEND_MODE.preview,
            requestedBy: user?.login ?? null,
        });
    }

    @Post('write')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Дослать KPI: запись',
        description:
            'Ставит задание: те же строки, что в предпросмотре, пишутся одной ' +
            'строгой пачкой — только те, кода которых в списке ещё нет (код ' +
            'строки — от номера операции), поэтому второе нажатие строк не ' +
            'задваивает. Только с confirm = true. Отвечает сразу состоянием ' +
            '«в очереди»; итог — какие строки записаны — читается опросом.',
    })
    @ApiBody({
        type: KpiResendWriteDto,
        description: 'Портал, номер операции и подтверждение записи.',
    })
    @ApiOkResponse({
        description: 'Запись поставлена (или уже идёт).',
        type: KpiResendStateDto,
    })
    @ApiBadRequestResponse({ description: 'Нет подтверждения confirm = true.' })
    @ApiNotFoundResponse({ description: 'Отчёта нет в журнале.' })
    @ApiConflictResponse({
        description: 'Отчёт сейчас выполняется — дождитесь его итога.',
    })
    write(
        @Body() dto: KpiResendWriteDto,
        @CurrentUser() user?: AuthUser,
    ): Promise<KpiResendStateDto> {
        return this.service.start({
            domain: dto.domain.trim(),
            operationId: dto.operationId,
            mode: KPI_RESEND_MODE.write,
            confirm: dto.confirm,
            requestedBy: user?.login ?? null,
        });
    }

    @Get()
    @ApiOperation({
        summary: 'Дослать KPI: состояние',
        description:
            'Состояние и, когда готово, итог предпросмотра или записи по ' +
            'отчёту. Хранится 3 дня; только чтение.',
    })
    @ApiOkResponse({
        description: 'Состояние шага «Дослать KPI».',
        type: KpiResendStateDto,
    })
    @ApiNotFoundResponse({ description: 'Шаг по этому отчёту не запускали.' })
    status(@Query() query: KpiResendQueryDto): Promise<KpiResendStateDto> {
        return this.service.state(
            query.domain.trim(),
            query.operationId,
            query.mode,
        );
    }
}
