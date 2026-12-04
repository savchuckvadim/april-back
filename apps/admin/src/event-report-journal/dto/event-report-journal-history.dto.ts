import { ApiProperty } from '@nestjs/swagger';
import {
    EVENT_FLOW_SUBJECT_KIND,
    EVENT_REPORT_FAILURE_STAGES,
    EVENT_REPORT_RETRY_SOURCES,
    EnumEventFlowStatus,
    type EventFlowSubject,
    type EventFlowSubjectKind,
    type EventReportFailureStage,
    type EventReportJournalFailure,
    type EventReportJournalOutcome,
    type EventReportJournalRetry,
    type EventReportRetrySource,
} from '@lib/event-report-flow';

/** Итог последней попытки отчёта. */
export class EventReportJournalOutcomeDto implements EventReportJournalOutcome {
    @ApiProperty({
        description:
            'Состояние последней попытки: в очереди, выполняется, выполнен, упал.',
        enum: EnumEventFlowStatus,
        example: EnumEventFlowStatus.FAILED,
    })
    status: EnumEventFlowStatus;

    @ApiProperty({
        description: 'Когда состояние сменилось, ISO.',
        example: '2026-12-04T08:09:47.000Z',
        type: String,
    })
    at: string;

    @ApiProperty({
        description:
            'Когда воркер взял попытку в работу, ISO; от него считаются даты строк KPI.',
        example: '2026-12-04T08:09:45.000Z',
        type: String,
        nullable: true,
    })
    startedAt: string | null;
}

/** Последний сбой отчёта. */
export class EventReportJournalFailureDto implements EventReportJournalFailure {
    @ApiProperty({
        description: 'Когда отчёт упал, ISO.',
        example: '2026-12-04T08:09:47.000Z',
        type: String,
    })
    at: string;

    @ApiProperty({
        description:
            'Этап сбоя: read — Битрикс не отдал карточки, ничего не записано; ' +
            'write — Битрикс не подтвердил запись, часть могла сохраниться; ' +
            'null — сбой не на записи в Битрикс (очередь, данные отчёта).',
        enum: EVENT_REPORT_FAILURE_STAGES,
        example: 'write',
        nullable: true,
    })
    stage: EventReportFailureStage | null;

    @ApiProperty({
        description: 'Что увидел менеджер.',
        example:
            'Битрикс не подтвердил запись отчёта — часть могла сохраниться. Проверьте задачу и карточку клиента: если отчёта там нет, отправьте его ещё раз.',
        type: String,
    })
    screen: string;

    @ApiProperty({
        description: 'Техническая причина — для разбора.',
        example:
            'Отчёт: Битрикс не выполнил основную пачку записи — Request failed with status code 500',
        type: String,
    })
    journal: string;
}

/** Повтор упавшего отчёта. */
export class EventReportJournalRetryDto implements EventReportJournalRetry {
    @ApiProperty({
        description: 'Когда повторили, ISO.',
        example: '2026-12-04T09:00:00.000Z',
        type: String,
    })
    at: string;

    @ApiProperty({
        description:
            'Откуда повтор: front — кнопка во фрейме, admin — админка.',
        enum: EVENT_REPORT_RETRY_SOURCES,
        example: 'admin',
    })
    source: EventReportRetrySource;

    @ApiProperty({
        description: 'Кто повторил (логин админки); null — фрейм.',
        example: 'vadim',
        type: String,
        nullable: true,
    })
    by: string | null;
}

/** Предмет замка дела: по нему второй отчёт по тому же делу — дубль. */
export class EventFlowSubjectDto implements EventFlowSubject {
    @ApiProperty({
        description: 'Вид предмета: task — дело, outcome — итог по сделке.',
        enum: Object.values(EVENT_FLOW_SUBJECT_KIND),
        example: EVENT_FLOW_SUBJECT_KIND.task,
    })
    kind: EventFlowSubjectKind;

    @ApiProperty({
        description: 'Ключ замка.',
        example: 'task:828507',
        type: String,
    })
    key: string;

    @ApiProperty({
        description: 'Итог словами — только у итога по сделке.',
        example: 'Отказ',
        type: String,
        required: false,
    })
    outcomeName?: string;
}
