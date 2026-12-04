import { ApiProperty } from '@nestjs/swagger';
import {
    EVENT_REPORT_FAILURE_STAGES,
    EnumEventFlowStatus,
    type EventReportFailureStage,
    type EventReportJournalEntry,
} from '@lib/event-report-flow';
import {
    EventReportJournalClientDto,
    EventReportJournalSenderDto,
} from './event-report-journal-people.dto';
import { EventReportJournalSummaryDto } from './event-report-journal-summary.dto';
import {
    EventFlowSubjectDto,
    EventReportJournalFailureDto,
    EventReportJournalOutcomeDto,
    EventReportJournalRetryDto,
} from './event-report-journal-history.dto';

/** Отчёт из журнала целиком — чтобы восстановить его руками. */
export class EventReportJournalEntryDto implements EventReportJournalEntry {
    @ApiProperty({
        description: 'Домен портала.',
        example: 'garantservisvoronezh.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Номер операции отчёта.',
        example: '0f2b7d0e-2a1e-4a63-9a0a-9f1f2a3b4c5d',
        type: String,
    })
    operationId: string;

    @ApiProperty({
        description: 'Когда отчёт принят, ISO.',
        example: '2026-12-04T08:09:44.000Z',
        type: String,
    })
    receivedAt: string;

    @ApiProperty({
        description:
            'Тело отчёта целиком, как его прислал фрейм (без ключей доступа).',
        type: Object,
        example: { domain: 'garantservisvoronezh.bitrix24.ru' },
    })
    dto: Record<string, unknown>;

    @ApiProperty({
        description: 'Кто отправил.',
        type: EventReportJournalSenderDto,
    })
    sender: EventReportJournalSenderDto;

    @ApiProperty({
        description: 'По кому отчёт.',
        type: EventReportJournalClientDto,
    })
    client: EventReportJournalClientDto;

    @ApiProperty({
        description: 'Что выбрал менеджер — словами.',
        type: EventReportJournalSummaryDto,
    })
    summary: EventReportJournalSummaryDto;

    @ApiProperty({
        description: 'Предмет замка дела; null — отчёт дело не занимает.',
        type: EventFlowSubjectDto,
        nullable: true,
    })
    lockSubject: EventFlowSubjectDto | null;

    @ApiProperty({
        description: 'Итог последней попытки.',
        type: EventReportJournalOutcomeDto,
    })
    outcome: EventReportJournalOutcomeDto;

    @ApiProperty({
        description: 'Последний сбой; null — отчёт не падал.',
        type: EventReportJournalFailureDto,
        nullable: true,
    })
    lastFailure: EventReportJournalFailureDto | null;

    @ApiProperty({
        description: 'Повторы — из фрейма и из админки.',
        type: [EventReportJournalRetryDto],
    })
    retries: EventReportJournalRetryDto[];
}

/** Строка списка «Отчёты с ошибкой». */
export class EventReportJournalRowDto {
    @ApiProperty({
        description: 'Когда отчёт упал (последний раз), ISO.',
        example: '2026-12-04T08:09:47.000Z',
        type: String,
    })
    failedAt: string;

    @ApiProperty({
        description: 'Когда отчёт принят, ISO.',
        example: '2026-12-04T08:09:44.000Z',
        type: String,
    })
    receivedAt: string;

    @ApiProperty({
        description: 'Домен портала.',
        example: 'garantservisvoronezh.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Номер операции — для детали, повтора и «Дослать KPI».',
        example: '0f2b7d0e-2a1e-4a63-9a0a-9f1f2a3b4c5d',
        type: String,
    })
    operationId: string;

    @ApiProperty({
        description: 'Кто отправил.',
        type: EventReportJournalSenderDto,
    })
    sender: EventReportJournalSenderDto;

    @ApiProperty({
        description: 'Клиент и дело.',
        type: EventReportJournalClientDto,
    })
    client: EventReportJournalClientDto;

    @ApiProperty({
        description: 'Этап сбоя кодом; null — не на записи в Битрикс.',
        enum: EVENT_REPORT_FAILURE_STAGES,
        example: 'write',
        nullable: true,
    })
    stage: EventReportFailureStage | null;

    @ApiProperty({
        description: 'Этап сбоя словами — что это значит для записанного.',
        example: 'Не подтверждена запись — часть могла сохраниться',
        type: String,
    })
    stageLabel: string;

    @ApiProperty({
        description: 'Что увидел менеджер.',
        example:
            'Битрикс не подтвердил запись отчёта — часть могла сохраниться. Проверьте задачу и карточку клиента: если отчёта там нет, отправьте его ещё раз.',
        type: String,
    })
    error: string;

    @ApiProperty({
        description: 'Техническая причина.',
        example:
            'Отчёт: Битрикс не выполнил основную пачку записи — Request failed with status code 500',
        type: String,
    })
    errorDetail: string;

    @ApiProperty({
        description: 'Состояние отчёта сейчас (по последней попытке).',
        enum: EnumEventFlowStatus,
        example: EnumEventFlowStatus.FAILED,
    })
    status: EnumEventFlowStatus;

    @ApiProperty({
        description: 'Сколько раз отчёт повторяли.',
        example: 1,
        type: Number,
    })
    retries: number;

    @ApiProperty({
        description: 'Последний повтор; null — не повторяли.',
        type: EventReportJournalRetryDto,
        nullable: true,
    })
    lastRetry: EventReportJournalRetryDto | null;

    @ApiProperty({
        description: 'Итог последнего повтора; null — не повторяли.',
        enum: EnumEventFlowStatus,
        example: EnumEventFlowStatus.DONE,
        nullable: true,
    })
    lastRetryOutcome: EnumEventFlowStatus | null;
}

/** Список «Отчёты с ошибкой» за 3 дня. */
export class EventReportJournalListDto {
    @ApiProperty({
        description: 'Отчёты, новые сверху (не больше 200).',
        type: [EventReportJournalRowDto],
    })
    items: EventReportJournalRowDto[];

    @ApiProperty({
        description: 'Сколько строк в ответе.',
        example: 1,
        type: Number,
    })
    total: number;
}
