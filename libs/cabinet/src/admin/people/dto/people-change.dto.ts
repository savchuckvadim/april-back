import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsIn,
    IsObject,
    IsOptional,
    IsString,
    IsUUID,
    Matches,
} from 'class-validator';
import {
    CABINET_ASSIGNABLE_ROLES,
    type CabinetAssignableRole,
} from '../../../domain/cabinet.constants';
import {
    PEOPLE_LIST_CODES,
    type PeopleListCode,
} from '../people-lists.registry';
import { BITRIX_USER_ID, BITRIX_USER_ID_MESSAGE } from './bitrix-user-id';

/** Роли, которые принимает смена роли: назначаемые и передача прав. */
export const CHANGEABLE_ROLES = ['owner', ...CABINET_ASSIGNABLE_ROLES] as const;

export class ChangePersonDto {
    @ApiPropertyOptional({
        description:
            'Новая роль: owner — передать права владельца (прежний станет сотрудником), director — директор, dept_head — руководитель отдела, group_head — руководитель группы, member — сотрудник. У заявки сначала принимается заявка.',
        type: String,
        enum: CHANGEABLE_ROLES,
        example: 'director',
    })
    @IsOptional()
    @IsIn(CHANGEABLE_ROLES)
    role?: CabinetAssignableRole | 'owner';

    @ApiPropertyOptional({
        description:
            'ID пользователя Битрикс24, с которым связать учётку; null — отвязать; не прислан — не менять.',
        type: String,
        nullable: true,
        example: '447',
    })
    @IsOptional()
    @IsString()
    @Matches(BITRIX_USER_ID, { message: BITRIX_USER_ID_MESSAGE })
    bitrixUserId?: string | null;
}

export class ChangePersonListsDto {
    @ApiProperty({
        description: 'ID пользователя Битрикс24, чьи отметки меняем.',
        type: String,
        example: '447',
    })
    @IsString()
    @Matches(BITRIX_USER_ID, { message: BITRIX_USER_ID_MESSAGE })
    bitrixUserId!: string;

    @ApiProperty({
        description:
            'Код списка → true (добавить) или false (убрать). Списки, которых здесь нет, и другие люди не меняются.',
        type: 'object',
        additionalProperties: { type: 'boolean' },
        example: { part_op: true, calls_rop: false },
    })
    @IsObject()
    lists!: Partial<Record<PeopleListCode, boolean>>;
}

export class PersonListsDto {
    @ApiProperty({
        description: 'ID пользователя Битрикс24 из запроса.',
        type: String,
        example: '447',
    })
    bitrixUserId!: string;

    @ApiProperty({
        description: 'Списки, в которых человек состоит после изменения.',
        type: String,
        isArray: true,
        enum: PEOPLE_LIST_CODES,
        example: ['part_op'],
    })
    lists!: PeopleListCode[];
}

export class TelegramLinkRequestDto {
    @ApiPropertyOptional({
        description:
            'ID учётки на портале. Нужно что-то одно: учётка или сотрудник.',
        type: String,
        example: '6f1c2b8e-3a1d-4c5e-9b7a-2d4e6f8a0b1c',
    })
    @IsOptional()
    @IsUUID()
    membershipId?: string;

    @ApiPropertyOptional({
        description:
            'ID пользователя Битрикс24 — для тех, кого в кабинет не заводили.',
        type: String,
        example: '447',
    })
    @IsOptional()
    @IsString()
    @Matches(BITRIX_USER_ID, { message: BITRIX_USER_ID_MESSAGE })
    bitrixUserId?: string;
}

export class TelegramLinkDto {
    @ApiProperty({
        description:
            'Ссылка на бота с кодом — её передают человеку; null — Telegram не сообщил имя бота, тогда код отправляют боту сообщением «/start КОД».',
        type: String,
        nullable: true,
        example:
            'https://t.me/april_clients_bot?start=ABCDEFGHJKMNPQRSTUVWXYZ2',
    })
    url!: string | null;

    @ApiProperty({
        description: 'Код привязки, одноразовый.',
        type: String,
        example: 'ABCDEFGHJKMNPQRSTUVWXYZ2',
    })
    code!: string;

    @ApiProperty({
        description: 'До какого времени действует (ISO).',
        type: String,
        example: '2027-01-01T09:00:00.000Z',
    })
    expiresAt!: string;

    @ApiProperty({
        description: 'Имя бота без «@»; null — Telegram не ответил.',
        type: String,
        nullable: true,
        example: 'april_clients_bot',
    })
    botUsername!: string | null;
}
