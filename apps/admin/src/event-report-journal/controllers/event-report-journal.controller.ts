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
    ApiBearerAuth,
    ApiBody,
    ApiConflictResponse,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, Role, Roles, type AuthUser } from '@lib/auth';
import { EventFlowOperationDto } from '@lib/event-report-flow';
import {
    EventReportJournalListQueryDto,
    EventReportJournalRefDto,
} from '../dto/event-report-journal-query.dto';
import {
    EventReportJournalEntryDto,
    EventReportJournalListDto,
} from '../dto/event-report-journal.dto';
import { EventReportJournalReadService } from '../services/event-report-journal-read.service';
import { EventReportRetryAdminService } from '../services/event-report-retry-admin.service';

/** Раздел админки «Отчёты с ошибкой» (журнал отчётов «Звонков» на 3 дня). */
export const EVENT_REPORT_JOURNAL_ADMIN_PATH = 'admin/event-report-journal';
export const EVENT_REPORT_JOURNAL_ADMIN_TAG = 'Admin Event Report Journal';

/**
 * Отчёты «Звонков», упавшие за 3 дня: список, отчёт целиком и «Повторить».
 * Журнал пишет event-sales; повтор ставит отчёт в ту же очередь тем же
 * operationId. В теле отчёта — данные клиентов, а повтор пишет в Битрикс
 * клиента — только суперпользователь.
 */
@ApiTags(EVENT_REPORT_JOURNAL_ADMIN_TAG)
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller(EVENT_REPORT_JOURNAL_ADMIN_PATH)
export class EventReportJournalController {
    constructor(
        private readonly reader: EventReportJournalReadService,
        private readonly retries: EventReportRetryAdminService,
    ) {}

    @Get('failed')
    @ApiOperation({
        summary: 'Отчёты с ошибкой за 3 дня',
        description:
            'Отчёты «Звонков», упавшие за последние 3 дня, новые сверху (не ' +
            'больше 200). Строка: когда упал, портал, сотрудник, клиент, дело, ' +
            'этап сбоя («не прочитали карточки» — ничего не записано; «не ' +
            'подтверждена запись» — часть могла сохраниться), текст ошибки, ' +
            'число повторов и итог последнего. Повторённые остаются в списке ' +
            'с итогом повтора. Без домена — все порталы.',
    })
    @ApiOkResponse({
        description: 'Список отчётов с ошибкой.',
        type: EventReportJournalListDto,
    })
    listFailed(
        @Query() query: EventReportJournalListQueryDto,
    ): Promise<EventReportJournalListDto> {
        return this.reader.listFailed(query.domain?.trim() || undefined);
    }

    @Get('entry')
    @ApiOperation({
        summary: 'Отчёт из журнала целиком',
        description:
            'Отчёт, как его прислал фрейм, и то же словами: что выбрал ' +
            'менеджер (результат, статус, план и его дата, комментарий, ' +
            'контакт), кто отправил, по кому, итог попыток, последний сбой ' +
            'и повторы — чтобы восстановить отчёт руками.',
    })
    @ApiOkResponse({
        description: 'Отчёт из журнала.',
        type: EventReportJournalEntryDto,
    })
    @ApiNotFoundResponse({
        description: 'Отчёта нет в журнале: он хранится 3 дня.',
    })
    entry(
        @Query() query: EventReportJournalRefDto,
    ): Promise<EventReportJournalEntryDto> {
        return this.reader.entry(query.domain.trim(), query.operationId);
    }

    @Post('retry')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Повторить упавший отчёт',
        description:
            'Ставит отчёт заново — как кнопка «Повторить» во фрейме: тот же ' +
            'operationId, дело занимается заново, новый джоб, статус ' +
            '«в очереди». Повтор и кто его сделал пишутся в журнал. Отчёт с ' +
            'этапом «не подтверждена запись» мог частично сохраниться — ' +
            'сначала проверьте задачу и карточку клиента.',
    })
    @ApiBody({
        type: EventReportJournalRefDto,
        description: 'Портал и номер операции отчёта.',
    })
    @ApiOkResponse({
        description: 'Отчёт поставлен в очередь заново.',
        type: EventFlowOperationDto,
    })
    @ApiNotFoundResponse({
        description: 'Отчёта нет в журнале: он хранится 3 дня.',
    })
    @ApiConflictResponse({
        description:
            'Отчёт сейчас выполняется или уже выполнен, либо дело занял ' +
            'другой отчёт — повтор не поставлен.',
    })
    retry(
        @Body() dto: EventReportJournalRefDto,
        @CurrentUser() user?: AuthUser,
    ): Promise<EventFlowOperationDto> {
        return this.retries.retry(
            dto.domain.trim(),
            dto.operationId,
            user?.login ?? null,
        );
    }
}
