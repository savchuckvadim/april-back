import { ApiProperty } from '@nestjs/swagger';
import {
    KPI_DIGEST_TASK_CLOSED_KINDS,
    KPI_DIGEST_TASK_EVER_KINDS,
    KPI_DIGEST_TASK_NOW_KINDS,
    type KpiDigestTaskClosedKind,
    type KpiDigestTaskEverKind,
    type KpiDigestTaskNowKind,
} from '../constants/digest-tasks.const';

/**
 * Задача в списке за числом дайджеста (ответ POST kpi-report/digest/tasks).
 * Валидаторов нет — DTO только исходящие.
 */

/** В каких колонках дня стоит задача. */
export class KpiDigestTaskFlagsDto {
    @ApiProperty({
        description: 'В «С утра»: стояла на день в начале рабочего дня.',
        type: Boolean,
        example: true,
    })
    morning: boolean;

    @ApiProperty({
        description:
            'В «С утра» и поставлена ночью — создана между 00:00 и началом ' +
            'рабочего дня.',
        type: Boolean,
        example: false,
    })
    morningNight: boolean;

    @ApiProperty({
        description: 'В «Хоть раз за день».',
        type: Boolean,
        example: true,
    })
    ever: boolean;

    @ApiProperty({
        description:
            'Стояла на день, но текущий срок вне дня (перенесена на другой день).',
        type: Boolean,
        example: false,
    })
    movedAway: boolean;

    @ApiProperty({
        description: 'В «Сейчас на день»: текущий срок внутри дня.',
        type: Boolean,
        example: true,
    })
    now: boolean;

    @ApiProperty({
        description: 'В «Закрыто за день»: закрыта в этот день.',
        type: Boolean,
        example: true,
    })
    closed: boolean;
}

/** Задача в списке за числом. */
export class KpiDigestTaskRowDto {
    @ApiProperty({
        description: 'ID задачи Битрикса.',
        type: Number,
        example: 829633,
    })
    id: number;

    @ApiProperty({
        description: 'Название задачи.',
        type: String,
        example: 'Холодный обзвон: ООО «Ромашка»',
    })
    title: string;

    @ApiProperty({
        description: 'Ссылка на задачу в Битриксе (карточка у ответственного).',
        type: String,
        example:
            'https://example.bitrix24.ru/company/personal/user/42/tasks/task/view/829633/',
    })
    url: string;

    @ApiProperty({
        description: 'ID ответственного (текущего).',
        type: Number,
        example: 42,
    })
    responsibleId: number;

    @ApiProperty({
        description: 'Когда создана, ISO.',
        type: String,
        nullable: true,
        example: '2026-12-04T09:51:03.000Z',
    })
    createdAt: string | null;

    @ApiProperty({
        description: 'Текущий срок, ISO; null — срока нет.',
        type: String,
        nullable: true,
        example: '2026-12-11T12:00:00.000Z',
    })
    deadlineNow: string | null;

    @ApiProperty({
        description:
            'Срок в начале рабочего дня, ISO; null — задача тогда ещё не ' +
            'существовала, не была открыта или срока не было.',
        type: String,
        nullable: true,
        example: '2026-12-10T12:00:00.000Z',
    })
    deadlineAtStart: string | null;

    @ApiProperty({
        description: 'Когда закрыта, ISO; null — не закрыта.',
        type: String,
        nullable: true,
        example: '2026-12-11T13:30:00.000Z',
    })
    closedAt: string | null;

    @ApiProperty({
        description: 'Закрыта сейчас («ждёт контроля» или «завершена»).',
        type: Boolean,
        example: true,
    })
    closed: boolean;

    @ApiProperty({
        description: 'В каких колонках дня стоит задача.',
        type: KpiDigestTaskFlagsDto,
    })
    flags: KpiDigestTaskFlagsDto;

    @ApiProperty({
        description:
            'Как попала в «Хоть раз за день»: morning — стояла с утра, ' +
            'addedCreated — создана после начала рабочего дня, addedMovedIn — ' +
            'перенесена в день или переоткрыта после начала, beforeStart — ' +
            'стояла только до начала рабочего дня; null — не в колонке.',
        type: String,
        enum: KPI_DIGEST_TASK_EVER_KINDS,
        nullable: true,
        example: 'addedMovedIn',
    })
    everKind: KpiDigestTaskEverKind | null;

    @ApiProperty({
        description:
            '«Сейчас на день»: closedInDay — закрыта в этот день, closedLater — ' +
            'закрыта позже, open — открыта; null — не в колонке.',
        type: String,
        enum: KPI_DIGEST_TASK_NOW_KINDS,
        nullable: true,
        example: 'closedInDay',
    })
    nowKind: KpiDigestTaskNowKind | null;

    @ApiProperty({
        description:
            '«Закрыто за день» по сроку: inDay — срок в этот день, overdue — ' +
            'старый просроченный, future — срок позже дня, noDeadline — без ' +
            'срока; null — не закрыта в этот день.',
        type: String,
        enum: KPI_DIGEST_TASK_CLOSED_KINDS,
        nullable: true,
        example: 'inDay',
    })
    closedKind: KpiDigestTaskClosedKind | null;

    @ApiProperty({
        description:
            'Привязки задачи к CRM как в Битриксе (UF_CRM_TASK): D_ — сделка, ' +
            'CO_ — компания, L_ — лид, C_ — контакт.',
        type: [String],
        example: ['CO_15', 'D_1024'],
    })
    crm: string[];
}
