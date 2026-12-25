import { ApiProperty } from '@nestjs/swagger';
import {
    CABINET_ROLES,
    type CabinetRole,
} from '../../../domain/cabinet.constants';
import type {
    PeopleListView,
    PeopleTable,
} from '../cabinet-people-read.service';
import {
    PEOPLE_LIST_CODES,
    PEOPLE_LIST_KINDS,
    type PeopleListCode,
    type PeopleListKind,
} from '../people-lists.registry';
import {
    PERSON_STATUSES,
    type PersonEmployee,
    type PersonMember,
    type PersonStatus,
    type PersonTelegram,
    type PersonView,
} from '../people.view';

export class PersonEmployeeDto implements PersonEmployee {
    @ApiProperty({
        description: 'Фамилия и имя из профиля Битрикса.',
        type: String,
        example: 'Смирнова Анна',
    })
    name!: string;

    @ApiProperty({
        description: 'Должность из профиля; null — не заполнена.',
        type: String,
        nullable: true,
        example: 'Руководитель отдела продаж',
    })
    position!: string | null;

    @ApiProperty({
        description: 'Отделы сотрудника по структуре портала.',
        type: [String],
        example: ['Отдел продаж'],
    })
    departments!: string[];

    @ApiProperty({
        description: 'Рабочий email из профиля; null — не заполнен.',
        type: String,
        nullable: true,
        example: 'smirnova@company.ru',
    })
    email!: string | null;
}

export class PersonMemberDto implements PersonMember {
    @ApiProperty({
        description: 'ID учётки на портале — адрес действий над человеком.',
        type: String,
        example: '6f1c2b8e-3a1d-4c5e-9b7a-2d4e6f8a0b1c',
    })
    id!: string;

    @ApiProperty({
        description: 'Email, с которым человек входит в кабинет.',
        type: String,
        nullable: true,
        example: 'smirnova@company.ru',
    })
    email!: string | null;

    @ApiProperty({
        description: 'Имя в учётке.',
        type: String,
        example: 'Анна',
    })
    firstName!: string;

    @ApiProperty({
        description: 'Фамилия в учётке.',
        type: String,
        example: 'Смирнова',
    })
    lastName!: string;

    @ApiProperty({
        description:
            'Роль: owner — владелец, director — директор, dept_head — руководитель отдела, group_head — руководитель группы, member — сотрудник, pending — заявка.',
        type: String,
        enum: CABINET_ROLES,
        example: 'dept_head',
    })
    role!: CabinetRole;

    @ApiProperty({
        description: 'Доступ снят; вернуть — завести человека ещё раз.',
        type: Boolean,
        example: false,
    })
    revoked!: boolean;

    @ApiProperty({
        description: 'Пароль задан — человек может входить с сайта.',
        type: Boolean,
        example: true,
    })
    hasPassword!: boolean;

    @ApiProperty({
        description:
            'Почта подтверждена: по ссылке подтверждения или установкой пароля из письма.',
        type: Boolean,
        example: true,
    })
    emailVerified!: boolean;
}

export class PersonTelegramDto implements PersonTelegram {
    @ApiProperty({
        description: 'ID привязки — по нему чат отвязывают.',
        type: String,
        example: '0b8f7c1e-6d4a-4f2b-8e9c-1a2b3c4d5e6f',
    })
    bindingId!: string;

    @ApiProperty({
        description: 'Имя пользователя Telegram без «@»; null — не задано.',
        type: String,
        nullable: true,
        example: 'anna_smirnova',
    })
    username!: string | null;

    @ApiProperty({
        description: 'Имя, как оно указано в Telegram.',
        type: String,
        nullable: true,
        example: 'Анна',
    })
    displayName!: string | null;
}

export class PersonDto implements PersonView {
    @ApiProperty({
        description:
            'Ключ строки: bx:<ID пользователя Битрикса> либо member:<ID учётки>, если у учётки нет своей строки сотрудника.',
        type: String,
        example: 'bx:447',
    })
    key!: string;

    @ApiProperty({
        description:
            'ID пользователя Битрикс24; null — учётка ни с кем не связана.',
        type: String,
        nullable: true,
        example: '447',
    })
    bitrixUserId!: string | null;

    @ApiProperty({
        description:
            'Сотрудник Битрикса; null — не найден или уволен (или Битрикс не ответил — см. employeesError).',
        type: PersonEmployeeDto,
        nullable: true,
    })
    employee!: PersonEmployeeDto | null;

    @ApiProperty({
        description: 'Учётка в кабинете; null — человека не заводили.',
        type: PersonMemberDto,
        nullable: true,
    })
    member!: PersonMemberDto | null;

    @ApiProperty({
        description: 'Привязанные чаты Telegram; пусто — не привязан.',
        type: [PersonTelegramDto],
    })
    telegram!: PersonTelegramDto[];

    @ApiProperty({
        description:
            'Списки, в которых человек состоит (отделы и рассылки). Ведутся по пользователю Битрикса, поэтому заполнены только в строках bx:<ID>.',
        type: String,
        isArray: true,
        enum: PEOPLE_LIST_CODES,
        example: ['part_op', 'calls_rop'],
    })
    lists!: PeopleListCode[];

    @ApiProperty({
        description:
            'Состояние: none — не заведён, request — заявка, active — заведён, revoked — доступ снят.',
        type: String,
        enum: PERSON_STATUSES,
        example: 'active',
    })
    status!: PersonStatus;
}

export class PeopleListDto implements PeopleListView {
    @ApiProperty({
        description: 'Код списка — его присылают в «Изменить списки».',
        type: String,
        enum: PEOPLE_LIST_CODES,
        example: 'part_op',
    })
    code!: PeopleListCode;

    @ApiProperty({
        description:
            'Вид: part — принадлежность (где работает), subscription — подписка (что получает).',
        type: String,
        enum: PEOPLE_LIST_KINDS,
        example: 'part',
    })
    kind!: PeopleListKind;

    @ApiProperty({
        description: 'Название для экрана.',
        type: String,
        example: 'ОП',
    })
    title!: string;

    @ApiProperty({
        description: 'Что значит отметка — одной фразой.',
        type: String,
        example: 'Работает в отделе продаж.',
    })
    description!: string;
}

export class PeopleTableDto implements PeopleTable {
    @ApiProperty({
        description:
            'Строка на человека: владелец, остальные заведённые, заявки, не заведённые сотрудники, ID из списков без сотрудника, снятые.',
        type: [PersonDto],
    })
    people!: PersonDto[];

    @ApiProperty({
        description: 'Списки портала в порядке показа.',
        type: [PeopleListDto],
    })
    lists!: PeopleListDto[];

    @ApiProperty({
        description:
            'Почему нет сотрудников Битрикса; null — получены. Учётки и люди из списков отдаются в любом случае.',
        type: String,
        nullable: true,
        example: null,
    })
    employeesError!: string | null;
}
