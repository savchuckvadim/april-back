import { ApiProperty } from '@nestjs/swagger';
import type {
    EventReportJournalClient,
    EventReportJournalPerson,
    EventReportJournalSender,
} from '@lib/event-report-flow';

/** Человек из отчёта: сотрудник Битрикса. */
export class EventReportJournalPersonDto implements EventReportJournalPerson {
    @ApiProperty({
        description: 'Id сотрудника в Битриксе.',
        example: 481,
        type: Number,
    })
    id: number;

    @ApiProperty({
        description: 'Имя, если отчёт его нёс; иначе null.',
        example: 'Иванов Иван',
        type: String,
        nullable: true,
    })
    name: string | null;
}

/** Кто отправил отчёт. */
export class EventReportJournalSenderDto implements EventReportJournalSender {
    @ApiProperty({
        description:
            'Сотрудник, от чьего имени отчёт (ответственный следующего шага).',
        example: 361,
        type: Number,
        nullable: true,
    })
    employeeId: number | null;

    @ApiProperty({
        description: 'Автор отчёта — кто нажал «Отправить» во фрейме.',
        example: 481,
        type: Number,
        nullable: true,
    })
    authorId: number | null;

    @ApiProperty({
        description:
            'Руководитель, отправивший отчёт за сотрудника; null — нет.',
        type: EventReportJournalPersonDto,
        nullable: true,
    })
    actingManager: EventReportJournalPersonDto | null;

    @ApiProperty({
        description:
            'Суперпользователь April в режиме «работать как»; null — нет.',
        type: EventReportJournalPersonDto,
        nullable: true,
    })
    impersonatedBy: EventReportJournalPersonDto | null;
}

/** По кому отчёт: клиент и закрываемое дело. */
export class EventReportJournalClientDto implements EventReportJournalClient {
    @ApiProperty({
        description: 'Компания клиента; null — отчёт без компании.',
        example: 187019,
        type: Number,
        nullable: true,
    })
    companyId: number | null;

    @ApiProperty({
        description: 'Сделка, из которой открыт отчёт; null — нет.',
        example: 131737,
        type: Number,
        nullable: true,
    })
    dealId: number | null;

    @ApiProperty({
        description: 'Лид клиента; null — нет.',
        example: null,
        type: Number,
        nullable: true,
    })
    leadId: number | null;

    @ApiProperty({
        description: 'Дело (задача), по которому отчёт; null — отчёт без дела.',
        example: 828507,
        type: Number,
        nullable: true,
    })
    taskId: number | null;

    @ApiProperty({
        description: 'Название дела, как его видел менеджер.',
        example: 'Холодный звонок ООО «Ромашка»',
        type: String,
        nullable: true,
    })
    taskTitle: string | null;
}
