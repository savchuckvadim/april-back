import { ApiProperty } from '@nestjs/swagger';
import type {
    EventReportJournalContact,
    EventReportJournalPlan,
    EventReportJournalSummary,
} from '@lib/event-report-flow';

/** Контакт отчёта или плана. */
export class EventReportJournalContactDto implements EventReportJournalContact {
    @ApiProperty({
        description: 'Id контакта в Битриксе; null — контакт без id.',
        example: 55120,
        type: Number,
        nullable: true,
    })
    id: number | null;

    @ApiProperty({
        description: 'Фамилия, имя, отчество контакта.',
        example: 'Петрова Анна',
        type: String,
        nullable: true,
    })
    name: string | null;

    @ApiProperty({
        description: 'Телефоны контакта, как их прислал фрейм.',
        example: ['+79001234567'],
        type: [String],
    })
    phones: string[];
}

/** Следующий шаг, который назначил менеджер. */
export class EventReportJournalPlanDto implements EventReportJournalPlan {
    @ApiProperty({
        description: 'Тип события словами.',
        example: 'Звонок',
        type: String,
        nullable: true,
    })
    type: string | null;

    @ApiProperty({
        description: 'Название следующего события.',
        example: 'Перезвонить по КП',
        type: String,
        nullable: true,
    })
    name: string | null;

    @ApiProperty({
        description: 'Срок следующего события, как его прислал фрейм.',
        example: '04.12.2026 13:15:00',
        type: String,
        nullable: true,
    })
    deadline: string | null;

    @ApiProperty({
        description: 'Ответственный за следующее событие.',
        example: 361,
        type: Number,
        nullable: true,
    })
    responsibleId: number | null;

    @ApiProperty({
        description: 'Контакт следующего события.',
        type: EventReportJournalContactDto,
        nullable: true,
    })
    contact: EventReportJournalContactDto | null;
}

/** Что выбрал менеджер — словами, для ручного восстановления отчёта. */
export class EventReportJournalSummaryDto implements EventReportJournalSummary {
    @ApiProperty({
        description: 'Итог разговора.',
        example: 'Результативный',
        type: String,
        nullable: true,
    })
    result: string | null;

    @ApiProperty({
        description: 'Статус работы с клиентом.',
        example: 'В работе',
        type: String,
        nullable: true,
    })
    workStatus: string | null;

    @ApiProperty({
        description: 'Тип отказа — только у отказа.',
        example: null,
        type: String,
        nullable: true,
    })
    failType: string | null;

    @ApiProperty({
        description: 'Причина отказа — только у отказа.',
        example: null,
        type: String,
        nullable: true,
    })
    failReason: string | null;

    @ApiProperty({
        description: 'Комментарий менеджера к отчёту.',
        example: 'Главбух на месте, договорились созвониться после обеда.',
        type: String,
        nullable: true,
    })
    comment: string | null;

    @ApiProperty({
        description: 'С кем говорили.',
        type: EventReportJournalContactDto,
        nullable: true,
    })
    contact: EventReportJournalContactDto | null;

    @ApiProperty({
        description: 'Следующий шаг; null — план не назначался.',
        type: EventReportJournalPlanDto,
        nullable: true,
    })
    plan: EventReportJournalPlanDto | null;

    @ApiProperty({
        description: 'Менеджер отметил, что презентация состоялась.',
        example: false,
        type: Boolean,
    })
    presentationDone: boolean;

    @ApiProperty({
        description: 'Презентация без плана (спонтанная).',
        example: false,
        type: Boolean,
    })
    unplannedPresentation: boolean;

    @ApiProperty({
        description: 'Режим отдела («Менеджер ТМЦ»); null — обычный отчёт ОП.',
        example: null,
        type: String,
        nullable: true,
    })
    department: string | null;
}
